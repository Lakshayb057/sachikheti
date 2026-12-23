import express from 'express';
import prisma, { isValidObjectId } from '../prisma.js';
import { verifyAdminToken } from '../middleware/auth.js';

const router = express.Router();

function generateSlug(title) {
  const ascii = (title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || `blog-${Date.now().toString().slice(-6)}`;
}

// GET /api/blogs - Public (published only); ?all=true returns all for Admin
router.get('/', async (req, res) => {
  try {
    const includeDrafts = req.query.all === 'true';
    const blogs = await prisma.blog.findMany({
      ...(includeDrafts ? {} : { where: { isPublished: true } }),
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, count: blogs.length, data: blogs });
  } catch (error) {
    console.error('Fetch blogs error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch blogs' });
  }
});

// GET /api/blogs/:idOrSlug
router.get('/:idOrSlug', async (req, res) => {
  try {
    const { idOrSlug } = req.params;
    const blog = isValidObjectId(idOrSlug)
      ? await prisma.blog.findUnique({ where: { id: idOrSlug } })
      : await prisma.blog.findUnique({ where: { slug: idOrSlug } });

    if (!blog) {
      return res.status(404).json({ success: false, message: 'Blog post not found' });
    }
    res.json({ success: true, data: blog });
  } catch (error) {
    console.error('Fetch blog detail error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch blog post' });
  }
});

// POST /api/blogs (Admin Only)
router.post('/', verifyAdminToken, async (req, res) => {
  try {
    const {
      title,
      slug,
      category = 'Farming Wisdom',
      author = 'SachiKheti LFPC Team',
      publishedDate,
      readTime = '4 min read',
      summary,
      content,
      imageUrl = '',
      isPublished = true,
    } = req.body;

    if (!title || !title.trim() || !summary || !summary.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Blog title and summary are required.',
      });
    }

    const baseSlug = (slug && slug.trim()) ? generateSlug(slug) : generateSlug(title);
    let candidateSlug = baseSlug;
    let counter = 1;
    while (await prisma.blog.findUnique({ where: { slug: candidateSlug } })) {
      candidateSlug = `${baseSlug}-${counter++}`;
    }

    const defaultDate = new Date().toLocaleDateString('en-US', {
      month: 'long',
      day: '2-digit',
      year: 'numeric',
    });

    const created = await prisma.blog.create({
      data: {
        title: title.trim(),
        slug: candidateSlug,
        category: (category && category.trim()) || 'Farming Wisdom',
        author: (author && author.trim()) || 'SachiKheti LFPC Team',
        publishedDate: (publishedDate && publishedDate.trim()) || defaultDate,
        readTime: (readTime && readTime.trim()) || '4 min read',
        summary: summary.trim(),
        content: (content && content.trim()) || `<p>${summary.trim()}</p>`,
        imageUrl: imageUrl ? imageUrl.trim() : null,
        isPublished: Boolean(isPublished),
      },
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('blogs:updated', { action: 'create', blog: created });
    }

    res.status(201).json({ success: true, message: 'Blog post published successfully', data: created });
  } catch (error) {
    console.error('Create blog error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to create blog post' });
  }
});

// PUT /api/blogs/:id (Admin Only)
router.put('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Blog post not found' });
    }

    const existing = await prisma.blog.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Blog post not found' });
    }

    const {
      title,
      slug,
      category,
      author,
      publishedDate,
      readTime,
      summary,
      content,
      imageUrl,
      isPublished,
    } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (category !== undefined) updateData.category = category.trim() || 'Farming Wisdom';
    if (author !== undefined) updateData.author = author.trim() || 'SachiKheti LFPC Team';
    if (publishedDate !== undefined) updateData.publishedDate = publishedDate.trim();
    if (readTime !== undefined) updateData.readTime = readTime.trim() || '4 min read';
    if (summary !== undefined) updateData.summary = summary.trim();
    if (content !== undefined) updateData.content = content.trim();
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl ? imageUrl.trim() : null;
    if (isPublished !== undefined) updateData.isPublished = Boolean(isPublished);

    if (slug !== undefined && slug.trim()) {
      let candidateSlug = generateSlug(slug);
      const clash = await prisma.blog.findFirst({
        where: { slug: candidateSlug, NOT: { id } },
      });
      if (clash) {
        candidateSlug = `${candidateSlug}-${Date.now().toString().slice(-4)}`;
      }
      updateData.slug = candidateSlug;
    }

    const updated = await prisma.blog.update({
      where: { id },
      data: updateData,
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('blogs:updated', { action: 'update', blog: updated });
    }

    res.json({ success: true, message: 'Blog post updated successfully', data: updated });
  } catch (error) {
    console.error('Update blog error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to update blog post' });
  }
});

// DELETE /api/blogs/:id (Admin Only)
router.delete('/:id', verifyAdminToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Blog post not found' });
    }

    const existing = await prisma.blog.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Blog post not found' });
    }

    await prisma.blog.delete({ where: { id } });

    const io = req.app.get('io');
    if (io) {
      io.emit('blogs:updated', { action: 'delete', id });
    }

    res.json({ success: true, message: 'Blog post deleted successfully' });
  } catch (error) {
    console.error('Delete blog error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to delete blog post' });
  }
});

export default router;
