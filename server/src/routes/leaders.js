import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken } from '../middleware/auth.js';

const router = express.Router();

// GET /api/leaders - Public (active leaders); ?all=true returns all for Admin
router.get('/', async (req, res) => {
  try {
    const includeInactive = req.query.all === 'true';
    const leaders = await prisma.leader.findMany({
      ...(includeInactive ? {} : { where: { isActive: true } }),
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    });
    res.json({ success: true, count: leaders.length, data: leaders });
  } catch (error) {
    console.error('Fetch leaders error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch leaders' });
  }
});

// POST /api/leaders (Admin Only)
router.post('/', verifyAdminToken, async (req, res) => {
  try {
    const {
      name,
      designation,
      company = 'Lamma Farmer Producer Co. Ltd.',
      badge = '',
      description,
      imageUrl,
      displayOrder = 0,
      isActive = true,
    } = req.body;

    if (!name || !name.trim() || !designation || !designation.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Leader name and designation are required.',
      });
    }

    const created = await prisma.leader.create({
      data: {
        name: name.trim(),
        designation: designation.trim().toUpperCase(),
        company: (company && company.trim()) || 'Lamma Farmer Producer Co. Ltd.',
        badge: badge ? badge.trim() : null,
        description: (description && description.trim()) || '',
        imageUrl: (imageUrl && imageUrl.trim()) || '/assets/brand/sachi-kheti-emblem.jpg',
        displayOrder: parseInt(displayOrder, 10) || 0,
        isActive: Boolean(isActive),
      },
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('leaders:updated', { action: 'create', leader: created });
    }

    res.status(201).json({ success: true, message: 'Leader added successfully', data: created });
  } catch (error) {
    console.error('Create leader error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to add leader' });
  }
});

// PUT /api/leaders/:id (Admin Only)
router.put('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Leader not found' });
    }

    const existing = await prisma.leader.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Leader not found' });
    }

    const {
      name,
      designation,
      company,
      badge,
      description,
      imageUrl,
      displayOrder,
      isActive,
    } = req.body;

    const updateData = {};
    if (name !== undefined) updateData.name = name.trim();
    if (designation !== undefined) updateData.designation = designation.trim().toUpperCase();
    if (company !== undefined) updateData.company = company.trim() || 'Lamma Farmer Producer Co. Ltd.';
    if (badge !== undefined) updateData.badge = badge ? badge.trim() : null;
    if (description !== undefined) updateData.description = description.trim();
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl.trim() || '/assets/brand/sachi-kheti-emblem.jpg';
    if (displayOrder !== undefined) updateData.displayOrder = parseInt(displayOrder, 10) || 0;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);

    const updated = await prisma.leader.update({
      where: { id },
      data: updateData,
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('leaders:updated', { action: 'update', leader: updated });
    }

    res.json({ success: true, message: 'Leader updated successfully', data: updated });
  } catch (error) {
    console.error('Update leader error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to update leader' });
  }
});

// DELETE /api/leaders/:id (Admin Only)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Leader not found' });
    }

    const existing = await prisma.leader.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Leader not found' });
    }

    await prisma.leader.delete({ where: { id } });

    const io = req.app.get('io');
    if (io) {
      io.emit('leaders:updated', { action: 'delete', id });
    }

    res.json({ success: true, message: 'Leader deleted successfully' });
  } catch (error) {
    console.error('Delete leader error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to delete leader' });
  }
});

export default router;
