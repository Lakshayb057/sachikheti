import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken } from '../middleware/auth.js';
import { broadcastRealtimeUpdate } from '../lib/broadcast.js';

const router = express.Router();

// Helper to generate unique order number e.g. SK-2026-8921
const generateOrderNumber = () => {
  const year = new Date().getFullYear();
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  return `SK-${year}-${randomSuffix}`;
};

// Helper to normalize items to an array for MongoDB storage and API responses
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

// Helper to shape order consistently for frontend clients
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

// POST /api/orders (Create Order)
router.post('/', async (req, res) => {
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
    if (!customerName || !customerPhone || !address || parsedItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Please provide all required delivery details and cart items.' });
    }

    let orderNumber = customOrderNumber || generateOrderNumber();
    if (!customOrderNumber) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const exists = await prisma.order.findUnique({ where: { orderNumber } });
        if (!exists) break;
        orderNumber = generateOrderNumber();
      }
    }

    const order = await prisma.order.create({
      data: {
        orderNumber,
        customerName,
        customerPhone,
        address,
        city,
        pincode,
        items: parsedItems,
        totalAmount: parseFloat(String(totalAmount || '0').replace(/[^0-9.]/g, '')) || 0,
        subtotal: parseOptionalNumber(subtotal),
        discount: parseOptionalNumber(discount),
        delivery: parseOptionalNumber(delivery),
        paymentMethod,
        paymentStatus: paymentStatus || (paymentMethod === 'RAZORPAY' && razorpayId ? 'COMPLETED' : 'PENDING'),
        orderStatus: orderStatus || (paymentMethod === 'RAZORPAY' ? 'CONFIRMED' : 'PENDING'),
        razorpayId,
        notes,
        billType: billType || null,
        rentalDetails: rentalDetails && typeof rentalDetails === 'object' ? rentalDetails : null,
      }
    });

    const formatted = formatOrder(order);

    // Real-time WebSocket IO Broadcast with Live Overview Metrics
    try {
      const io = req.app.get('io');
      if (io) {
        await broadcastRealtimeUpdate(io, 'orders:updated', { action: 'create', order: formatted });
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
    console.error('Create order error:', error);
    res.status(500).json({ success: false, message: 'Failed to place order' });
  }
});

// GET /api/orders (Admin Only - List All Orders)
router.get('/', verifyAdminToken, async (req, res) => {
  try {
    const { status, paymentMethod } = req.query;
    const where = {};

    if (status && status !== 'all') {
      where.orderStatus = status;
    }

    if (paymentMethod && paymentMethod !== 'all') {
      where.paymentMethod = paymentMethod;
    }

    const orders = await prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    const formattedOrders = orders.map(formatOrder);

    res.json({ success: true, count: formattedOrders.length, data: formattedOrders });
  } catch (error) {
    console.error('Fetch orders error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch orders' });
  }
});

// GET /api/orders/track/:orderNumber (Public Order Tracking)
router.get('/track/:orderNumber', async (req, res) => {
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

// PATCH /api/orders/:id/status (Admin Only)
router.patch('/:id/status', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const { orderStatus, paymentStatus, status } = req.body;

    const finalStatus = orderStatus || status;
    const updateData = {};
    if (finalStatus) updateData.orderStatus = finalStatus;
    if (paymentStatus) updateData.paymentStatus = paymentStatus;

    const updated = await prisma.order.update({
      where: { id },
      data: updateData,
    });

    const formatted = formatOrder(updated);

    const io = req.app.get('io');
    if (io) {
      await broadcastRealtimeUpdate(io, 'orders:updated', { action: 'status_update', order: formatted });
    }

    res.json({ success: true, message: 'Order status updated', data: formatted });
  } catch (error) {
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

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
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

    const updated = await prisma.order.update({
      where: { id },
      data: updateData,
    });

    const formatted = formatOrder(updated);

    const io = req.app.get('io');
    if (io) {
      await broadcastRealtimeUpdate(io, 'orders:updated', { action: 'update', order: formatted });
    }

    res.json({ success: true, message: 'Order updated successfully', data: formatted });
  } catch (error) {
    console.error('Update order error:', error);
    res.status(500).json({ success: false, message: 'Failed to update order' });
  }
});

// DELETE /api/orders/:id (Admin Only - Delete order)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    await prisma.order.delete({
      where: { id }
    });

    const io = req.app.get('io');
    if (io) {
      await broadcastRealtimeUpdate(io, 'orders:updated', { action: 'delete', id });
    }

    res.json({ success: true, message: 'Order deleted successfully from database' });
  } catch (error) {
    console.error('Delete order error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete order' });
  }
});

export default router;
