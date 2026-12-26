import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken, optionalAdminToken } from '../middleware/auth.js';
import { orderPaymentLimiter } from '../middleware/security.js';
import { broadcastRealtimeUpdate } from '../lib/broadcast.js';

const router = express.Router();

class InsufficientStockError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InsufficientStockError';
    this.statusCode = 409;
  }
}

const generateOrderNumber = () => {
  const year = new Date().getFullYear();
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  return `SK-${year}-${randomSuffix}`;
};

function parseOrderItems(items) {
  if (Array.isArray(items)) return items;
  if (typeof items === 'string') {
    try {
      const parsed = JSON.parse(items);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }
  return items && typeof items === 'object' ? [items] : [];
}

function formatOrder(order) {
  if (!order) return order;
  return {
    ...order,
    status: order.orderStatus,
    items: parseOrderItems(order.items),
  };
}

function parseOptionalNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
  return isNaN(num) ? null : num;
}

/**
 * Atomically adjust product stock within a Prisma ACID transaction.
 * direction = -1 decrements stock (checks gte qty); direction = +1 restores stock.
 */
async function adjustStockForItems(tx, items, direction) {
  const validItems = items
    .map((item) => ({
      prodId: item?.productId || item?.id,
      qty: Math.max(1, parseInt(item?.quantity, 10) || 1),
    }))
    .filter((entry) => isValidObjectId(entry.prodId));

  if (validItems.length === 0) return false;

  const products = await tx.product.findMany({
    where: { id: { in: validItems.map((v) => v.prodId) } },
    select: { id: true, title: true, stockCount: true, inStock: true },
  });
  const prodMap = new Map(products.map((p) => [p.id, p]));

  let stockChanged = false;
  for (const { prodId, qty } of validItems) {
    const product = prodMap.get(prodId);
    if (!product) continue;

    if (direction < 0) {
      const res = await tx.product.updateMany({
        where: { id: prodId, stockCount: { gte: qty } },
        data: { stockCount: { decrement: qty } },
      });
      if (res.count === 0) {
        throw new InsufficientStockError(
          `Insufficient stock for "${product.title}". Available: ${product.stockCount}, Requested: ${qty}.`
        );
      }
      if (product.stockCount - qty <= 0) {
        await tx.product.update({ where: { id: prodId }, data: { inStock: false } });
      }
      stockChanged = true;
    } else if (direction > 0) {
      await tx.product.update({
        where: { id: prodId },
        data: {
          stockCount: { increment: qty },
          inStock: true,
        },
      });
      stockChanged = true;
    }
  }
  return stockChanged;
}

const TX_OPTIONS = { maxWait: 10000, timeout: 20000 };

// POST /api/orders (Create Order with ACID stock reservation & anti-tampering price check)
router.post('/', orderPaymentLimiter, optionalAdminToken, async (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      address,
      city = 'Fatehabad',
      pincode = '',
      items,
      totalAmount,
      subtotal,
      discount,
      delivery,
      paymentMethod = 'WHATSAPP',
      paymentStatus,
      orderStatus,
      orderNumber: customOrderNumber,
      notes = '',
      razorpayId = null,
      billType = null,
      rentalDetails = null,
    } = req.body;

    const parsedItems = parseOrderItems(items);
    const phoneDigits = String(customerPhone || '').replace(/\D/g, '');
    if (!customerName || !customerPhone || phoneDigits.length < 10 || !address || parsedItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide customer name, a valid 10-digit contact number, farm location, and cart items.',
      });
    }

    const isAdminCaller = Boolean(req.admin);

    let orderNumber = customOrderNumber && isAdminCaller ? customOrderNumber : generateOrderNumber();
    if (!customOrderNumber || !isAdminCaller) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const exists = await prisma.order.findUnique({ where: { orderNumber } });
        if (!exists) break;
        orderNumber = generateOrderNumber();
      }
    }

    const finalOrderStatus = isAdminCaller
      ? (orderStatus || (paymentMethod === 'RAZORPAY' ? 'CONFIRMED' : 'PENDING'))
      : (paymentMethod === 'RAZORPAY' && razorpayId ? 'CONFIRMED' : 'PENDING');

    const finalPaymentStatus = isAdminCaller
      ? (paymentStatus || (paymentMethod === 'RAZORPAY' && razorpayId ? 'COMPLETED' : 'PENDING'))
      : (paymentMethod === 'RAZORPAY' && razorpayId ? 'PAID' : 'PENDING');

    let stockChanged = false;
    const order = await prisma.$transaction(async (tx) => {
      let verifiedItems = parsedItems;
      let computedTotal = parseFloat(String(totalAmount || '0').replace(/[^0-9.]/g, '')) || 0;

      // For public storefront orders, enforce authoritative prices from MongoDB to prevent client-side price tampering
      if (!isAdminCaller) {
        const itemIds = parsedItems.map((it) => it?.productId || it?.id).filter((id) => isValidObjectId(id));
        if (itemIds.length !== parsedItems.length) {
          throw Object.assign(new Error('Invalid product reference in cart.'), { statusCode: 400 });
        }
        const dbProducts = await tx.product.findMany({
          where: { id: { in: itemIds } },
          select: { id: true, title: true, titlePunjabi: true, price: true, unit: true },
        });
        const dbMap = new Map(dbProducts.map((p) => [p.id, p]));

        let serverTotal = 0;
        verifiedItems = parsedItems.map((it) => {
          const prodId = it.productId || it.id;
          const dbProd = dbMap.get(prodId);
          if (!dbProd) {
            throw Object.assign(new Error(`Product "${it.title || prodId}" no longer exists.`), { statusCode: 400 });
          }
          const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
          serverTotal += dbProd.price * qty;
          return {
            ...it,
            productId: dbProd.id,
            title: dbProd.title,
            titlePunjabi: dbProd.titlePunjabi,
            price: dbProd.price,
            quantity: qty,
            unit: dbProd.unit,
          };
        });
        computedTotal = serverTotal;
      }

      if (finalOrderStatus !== 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, verifiedItems, -1);
      }

      return tx.order.create({
        data: {
          orderNumber,
          customerName,
          customerPhone,
          address,
          city,
          pincode,
          items: verifiedItems,
          totalAmount: computedTotal,
          subtotal: isAdminCaller ? parseOptionalNumber(subtotal) : computedTotal,
          discount: isAdminCaller ? parseOptionalNumber(discount) : null,
          delivery: isAdminCaller ? parseOptionalNumber(delivery) : null,
          paymentMethod,
          paymentStatus: finalPaymentStatus,
          orderStatus: finalOrderStatus,
          razorpayId,
          notes,
          billType: billType || null,
          rentalDetails: rentalDetails && typeof rentalDetails === 'object' ? rentalDetails : null,
        },
      });
    }, TX_OPTIONS);

    const formatted = formatOrder(order);

    try {
      const io = req.app.get('io');
      if (io) {
        broadcastRealtimeUpdate(io, 'orders:updated', { action: 'create', order: formatted });
        if (stockChanged) {
          io.emit('products:updated', { action: 'stock_adjust', orderId: formatted.id });
        }
      }
    } catch (ioErr) {
      console.warn('Socket broadcast warning:', ioErr.message);
    }

    res.status(201).json({
      success: true,
      message: 'Order placed successfully',
      data: formatted,
    });
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      return res.status(409).json({ success: false, code: 'INSUFFICIENT_STOCK', message: error.message });
    }
    if (error.statusCode === 400) {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error('Create order error:', error);
    res.status(500).json({ success: false, message: 'Failed to place order' });
  }
});

// GET /api/orders (Admin Only - List All Orders)
router.get('/', verifyAdminToken, async (req, res) => {
  try {
    const { status, paymentMethod, contact } = req.query;
    const where = {};

    if (status && status !== 'all') {
      where.orderStatus = status;
    }

    if (paymentMethod && paymentMethod !== 'all') {
      where.paymentMethod = paymentMethod;
    }

    let orders = await prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    if (contact && String(contact).trim()) {
      const rawContact = String(contact).trim().toLowerCase();
      const contactDigits = rawContact.replace(/\D/g, '');
      orders = orders.filter((o) => {
        const phoneStr = String(o.customerPhone || '').toLowerCase();
        const phoneDigits = phoneStr.replace(/\D/g, '');
        if (contactDigits.length >= 3) {
          return phoneDigits.includes(contactDigits) || phoneStr.includes(rawContact);
        }
        return phoneStr.includes(rawContact);
      });
    }

    const formattedOrders = orders.map(formatOrder);

    res.json({ success: true, count: formattedOrders.length, data: formattedOrders });
  } catch (error) {
    console.error('Fetch orders error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch orders' });
  }
});

// GET /api/orders/track/:orderNumber (Public Order Tracking - rate limited)
router.get('/track/:orderNumber', orderPaymentLimiter, async (req, res) => {
  try {
    const order = await prisma.order.findUnique({
      where: { orderNumber: req.params.orderNumber },
    });

    if (!order) {
      return res.status(404).json({ success: false, message: 'No order found with this tracking number' });
    }

    res.json({ success: true, data: formatOrder(order) });
  } catch (error) {
    console.error('Track order error:', error);
    res.status(500).json({ success: false, message: 'Failed to track order' });
  }
});

// PATCH /api/orders/:id/status (Admin Only - ACID stock restore on CANCELLED)
router.patch('/:id/status', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const { orderStatus, paymentStatus, status } = req.body;
    const finalStatus = orderStatus || status;

    let stockChanged = false;
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) return null;

      const items = parseOrderItems(existing.items);
      if (finalStatus === 'CANCELLED' && existing.orderStatus !== 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, items, +1);
      } else if (finalStatus && finalStatus !== 'CANCELLED' && existing.orderStatus === 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, items, -1);
      }

      const updateData = {};
      if (finalStatus) updateData.orderStatus = finalStatus;
      if (paymentStatus) updateData.paymentStatus = paymentStatus;

      return tx.order.update({ where: { id }, data: updateData });
    }, TX_OPTIONS);

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const formatted = formatOrder(updated);

    const io = req.app.get('io');
    if (io) {
      broadcastRealtimeUpdate(io, 'orders:updated', { action: 'status_update', order: formatted });
      if (stockChanged) {
        io.emit('products:updated', { action: 'stock_adjust', orderId: id });
      }
    }

    res.json({ success: true, message: 'Order status updated', data: formatted });
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      return res.status(409).json({ success: false, code: 'INSUFFICIENT_STOCK', message: error.message });
    }
    console.error('Update order status error:', error);
    res.status(500).json({ success: false, message: 'Failed to update order status' });
  }
});

// PUT /api/orders/:id (Admin Only - Update full order details)
router.put('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const {
      customerName,
      customerPhone,
      address,
      city,
      pincode,
      totalAmount,
      orderStatus,
      paymentStatus,
      paymentMethod,
      notes,
      items,
      billType,
      rentalDetails,
    } = req.body;

    let stockChanged = false;
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) return null;

      const existingItems = parseOrderItems(existing.items);
      if (orderStatus === 'CANCELLED' && existing.orderStatus !== 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, existingItems, +1);
      } else if (orderStatus && orderStatus !== 'CANCELLED' && existing.orderStatus === 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, items !== undefined ? parseOrderItems(items) : existingItems, -1);
      }

      const updateData = {};
      if (customerName !== undefined) updateData.customerName = customerName;
      if (customerPhone !== undefined) updateData.customerPhone = customerPhone;
      if (address !== undefined) updateData.address = address;
      if (city !== undefined) updateData.city = city;
      if (pincode !== undefined) updateData.pincode = pincode;
      if (totalAmount !== undefined) updateData.totalAmount = parseFloat(totalAmount);
      if (orderStatus !== undefined) updateData.orderStatus = orderStatus;
      if (paymentStatus !== undefined) updateData.paymentStatus = paymentStatus;
      if (paymentMethod !== undefined) updateData.paymentMethod = paymentMethod;
      if (notes !== undefined) updateData.notes = notes;
      if (items !== undefined) updateData.items = parseOrderItems(items);
      if (billType !== undefined) updateData.billType = billType;
      if (rentalDetails !== undefined) updateData.rentalDetails = rentalDetails;

      return tx.order.update({ where: { id }, data: updateData });
    }, TX_OPTIONS);

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const formatted = formatOrder(updated);

    const io = req.app.get('io');
    if (io) {
      broadcastRealtimeUpdate(io, 'orders:updated', { action: 'update', order: formatted });
      if (stockChanged) {
        io.emit('products:updated', { action: 'stock_adjust', orderId: id });
      }
    }

    res.json({ success: true, message: 'Order updated successfully', data: formatted });
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      return res.status(409).json({ success: false, code: 'INSUFFICIENT_STOCK', message: error.message });
    }
    console.error('Update order error:', error);
    res.status(500).json({ success: false, message: 'Failed to update order' });
  }
});

// DELETE /api/orders/:id (Admin Only - ACID stock restore + delete)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    let stockChanged = false;
    const deleted = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) return null;

      if (existing.orderStatus !== 'CANCELLED') {
        stockChanged = await adjustStockForItems(tx, parseOrderItems(existing.items), +1);
      }

      return tx.order.delete({ where: { id } });
    }, TX_OPTIONS);

    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const io = req.app.get('io');
    if (io) {
      broadcastRealtimeUpdate(io, 'orders:updated', { action: 'delete', id });
      if (stockChanged) {
        io.emit('products:updated', { action: 'stock_adjust', orderId: id });
      }
    }

    res.json({ success: true, message: 'Order deleted successfully from database' });
  } catch (error) {
    console.error('Delete order error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete order' });
  }
});

export default router;
