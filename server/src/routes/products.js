import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken } from '../middleware/auth.js';
import { broadcastRealtimeUpdate } from '../lib/broadcast.js';

const router = express.Router();

// Helper to sanitize formatted price strings (e.g. "₹2,500", "2,500", "450")
function sanitizePrice(val) {
  if (val === null || val === undefined) return 0;
  const clean = String(val).replace(/[^0-9.]/g, '');
  const parsed = parseFloat(clean);
  return isNaN(parsed) ? 0 : parsed;
}

// Helper to normalize product specs into structured JSON for MongoDB
function parseSpecs(specs) {
  if (specs === undefined) return undefined;
  if (specs === null || specs === '') return null;
  if (typeof specs === 'object') return specs;
  if (typeof specs === 'string') {
    const trimmed = specs.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return typeof parsed === 'object' && parsed !== null ? parsed : { Notes: String(parsed) };
    } catch {
      return { Notes: trimmed };
    }
  }
  return null;
}

// GET /api/products
router.get('/', async (req, res) => {
  try {
    const { category, search, featured } = req.query;

    const where = {};

    if (category && category !== 'all') {
      where.category = { slug: category };
    }

    if (featured === 'true') {
      where.featured = true;
    }

    if (search && search.trim() !== '') {
      where.OR = [
        { title: { contains: search.trim(), mode: 'insensitive' } },
        { titlePunjabi: { contains: search.trim(), mode: 'insensitive' } },
        { description: { contains: search.trim(), mode: 'insensitive' } },
      ];
    }

    const products = await prisma.product.findMany({
      where,
      include: {
        category: {
          select: { id: true, name: true, namePunjabi: true, slug: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json({ success: true, count: products.length, data: products });
  } catch (error) {
    console.error('Fetch products error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch products' });
  }
});

// GET /api/products/:id
router.get('/:id', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const product = await prisma.product.findUnique({
      where: { id: req.params.id },
      include: { category: true }
    });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    res.json({ success: true, data: product });
  } catch (error) {
    console.error('Fetch product detail error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch product' });
  }
});

// POST /api/products (Admin Only)
router.post('/', verifyAdminToken, async (req, res) => {
  try {
    const {
      title,
      titlePunjabi,
      description,
      price,
      unit,
      imageUrl,
      categoryId,
      inStock = true,
      stockCount = 50,
      featured = false,
      specs
    } = req.body;

    if (!title || price === undefined || price === '' || !categoryId) {
      return res.status(400).json({ success: false, message: 'Title, price, and category are required.' });
    }

    if (!isValidObjectId(categoryId)) {
      return res.status(400).json({ success: false, message: 'Invalid category ID.' });
    }

    const categoryExists = await prisma.category.findUnique({ where: { id: categoryId } });
    if (!categoryExists) {
      return res.status(400).json({ success: false, message: 'Selected category does not exist.' });
    }

    const newProduct = await prisma.product.create({
      data: {
        title: title.trim(),
        titlePunjabi: (titlePunjabi && titlePunjabi.trim()) ? titlePunjabi.trim() : title.trim(),
        description: description || '',
        price: sanitizePrice(price),
        unit: unit || 'Unit',
        imageUrl: imageUrl || 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80',
        categoryId,
        inStock: Boolean(inStock),
        stockCount: parseInt(stockCount, 10) || 0,
        featured: Boolean(featured),
        specs: parseSpecs(specs) ?? null,
      },
      include: { category: true }
    });

    // Real-time WebSocket IO Broadcast with Live Overview Metrics
    try {
      const io = req.app.get('io');
      if (io) {
        await broadcastRealtimeUpdate(io, 'products:updated', { action: 'create', product: newProduct });
      }
    } catch (ioErr) {
      console.warn('Socket broadcast warning:', ioErr.message);
    }

    res.status(201).json({ success: true, message: 'Product created successfully', data: newProduct });
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to create product' });
  }
});

// PUT /api/products/:id (Admin Only)
router.put('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const {
      title,
      titlePunjabi,
      description,
      price,
      unit,
      imageUrl,
      categoryId,
      inStock,
      stockCount,
      featured,
      specs
    } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title;
    if (titlePunjabi !== undefined) updateData.titlePunjabi = titlePunjabi;
    if (description !== undefined) updateData.description = description;
    if (price !== undefined) updateData.price = sanitizePrice(price);
    if (unit !== undefined) updateData.unit = unit;
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
    if (categoryId !== undefined) {
      if (!isValidObjectId(categoryId)) {
        return res.status(400).json({ success: false, message: 'Invalid category ID.' });
      }
      updateData.categoryId = categoryId;
    }
    if (inStock !== undefined) updateData.inStock = Boolean(inStock);
    if (stockCount !== undefined) updateData.stockCount = parseInt(stockCount, 10);
    if (featured !== undefined) updateData.featured = Boolean(featured);
    if (specs !== undefined) {
      updateData.specs = parseSpecs(specs);
    }

    const updated = await prisma.product.update({
      where: { id },
      data: updateData,
      include: { category: true }
    });

    // Real-time WebSocket IO Broadcast with Live Overview Metrics
    try {
      const io = req.app.get('io');
      if (io) {
        await broadcastRealtimeUpdate(io, 'products:updated', { action: 'update', product: updated });
      }
    } catch (ioErr) {
      console.warn('Socket broadcast warning:', ioErr.message);
    }

    res.json({ success: true, message: 'Product updated successfully', data: updated });
  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to update product' });
  }
});

// DELETE /api/products/:id (Admin Only)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    await prisma.product.delete({
      where: { id }
    });

    // Real-time WebSocket IO Broadcast with Live Overview Metrics
    const io = req.app.get('io');
    if (io) {
      await broadcastRealtimeUpdate(io, 'products:updated', { action: 'delete', id });
    }

    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Delete product error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete product' });
  }
});

export default router;
