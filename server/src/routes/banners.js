import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken } from '../middleware/auth.js';

const router = express.Router();

// GET /api/banners (Public by default; ?all=true returns all banners for Admin)
router.get('/', async (req, res) => {
  try {
    const includeInactive = req.query.all === 'true';
    const banners = await prisma.banner.findMany({
      ...(includeInactive ? {} : { where: { isActive: true } }),
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: banners });
  } catch (error) {
    console.error('Fetch banners error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch banners' });
  }
});

// POST /api/banners (Admin Only - Create Banner)
router.post('/', verifyAdminToken, async (req, res) => {
  try {
    const { title, message, isActive = true, link } = req.body;
    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required' });
    }

    const newBanner = await prisma.banner.create({
      data: {
        title: title.trim(),
        message: message.trim(),
        isActive: Boolean(isActive),
        link: link ? link.trim() : null,
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('banners:updated', { action: 'create', banner: newBanner });
    }

    res.status(201).json({ success: true, message: 'Banner created successfully', data: newBanner });
  } catch (error) {
    console.error('Create banner error:', error);
    res.status(500).json({ success: false, message: 'Failed to create banner' });
  }
});

// PUT /api/banners/:id (Admin Only - Upserts gracefully if legacy ID or missing)
router.put('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, message, isActive, link } = req.body;

    let target = isValidObjectId(id)
      ? await prisma.banner.findUnique({ where: { id } })
      : await prisma.banner.findFirst({ orderBy: { createdAt: 'desc' } });

    let updated;
    if (target) {
      updated = await prisma.banner.update({
        where: { id: target.id },
        data: {
          ...(title !== undefined && { title: title.trim() }),
          ...(message !== undefined && { message: message.trim() }),
          ...(isActive !== undefined && { isActive: Boolean(isActive) }),
          ...(link !== undefined && { link: link ? link.trim() : null }),
        },
      });
    } else {
      if (!title || !message) {
        return res.status(400).json({ success: false, message: 'Title and message are required' });
      }
      updated = await prisma.banner.create({
        data: {
          title: title.trim(),
          message: message.trim(),
          isActive: isActive !== undefined ? Boolean(isActive) : true,
          link: link ? link.trim() : null,
        },
      });
    }

    const io = req.app.get('io');
    if (io) {
      io.emit('banners:updated', { action: 'update', banner: updated });
    }

    res.json({ success: true, message: 'Banner updated', data: updated });
  } catch (error) {
    console.error('Update banner error:', error);
    res.status(500).json({ success: false, message: 'Failed to update banner' });
  }
});

// DELETE /api/banners/:id (Admin Only - Delete Banner)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Banner not found' });
    }

    const existing = await prisma.banner.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Banner not found' });
    }

    await prisma.banner.delete({
      where: { id }
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('banners:updated', { action: 'delete', id });
    }

    res.json({ success: true, message: 'Banner deleted successfully' });
  } catch (error) {
    console.error('Delete banner error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete banner' });
  }
});

export default router;
