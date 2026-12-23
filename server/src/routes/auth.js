import express from 'express';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import prisma, { isValidObjectId } from '../prisma.js';
import {
  loginRateLimiter,
  checkAccountLock,
  recordFailedLogin,
  clearFailedLogins,
} from '../middleware/security.js';

const router = express.Router();

export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
};

// Pre-computed Argon2id dummy hash to prevent user-enumeration timing leaks
const DUMMY_ARGON2_HASH = await argon2.hash('SachiKheti_Dummy_Timing_Guard_2026!', ARGON2_OPTIONS);

const getJwtSecret = () =>
  process.env.JWT_SECRET || 'sachikheti_jwt_secret_lfpc_superadmin_2026';

// POST /api/auth/login (Rate limited + Account lockout + Argon2id)
router.post('/login', loginRateLimiter, async (req, res) => {
  try {
    const { username, password } = req.body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({
        success: false,
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Username and password are required.',
      });
    }

    const cleanUsername = username.trim();
    const lockStatus = checkAccountLock(cleanUsername);
    if (lockStatus.locked) {
      res.setHeader('Retry-After', String(lockStatus.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        statusCode: 429,
        code: 'ACCOUNT_LOCKED',
        retryAfterSeconds: lockStatus.retryAfterSeconds,
        message: `Too many failed login attempts. Account temporarily locked for ${Math.ceil(lockStatus.retryAfterSeconds / 60)} minute(s).`,
      });
    }

    const admin = await prisma.admin.findUnique({
      where: { username: cleanUsername },
    });

    if (!admin) {
      await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
      recordFailedLogin(cleanUsername);
      return res.status(401).json({
        success: false,
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid admin username or password.',
      });
    }

    let isMatch = false;
    const isArgon2Hash = admin.passwordHash?.startsWith('$argon2');
    if (isArgon2Hash) {
      isMatch = await argon2.verify(admin.passwordHash, password).catch(() => false);
    } else {
      isMatch = await bcrypt.compare(password, admin.passwordHash);
      // Transparently upgrade legacy bcrypt hash to Argon2id on successful login
      if (isMatch) {
        const upgradedHash = await argon2.hash(password, ARGON2_OPTIONS);
        await prisma.admin.update({
          where: { id: admin.id },
          data: { passwordHash: upgradedHash },
        }).catch(() => {});
      }
    }

    if (!isMatch) {
      recordFailedLogin(cleanUsername);
      return res.status(401).json({
        success: false,
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid admin username or password.',
      });
    }

    clearFailedLogins(cleanUsername);

    const token = jwt.sign(
      { id: admin.id, username: admin.username, role: admin.role },
      getJwtSecret(),
      { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.status(200).json({
      success: true,
      statusCode: 200,
      message: 'Login successful. Argon2id & MongoDB session verified.',
      token,
      admin: {
        id: admin.id,
        username: admin.username,
        role: admin.role,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      statusCode: 500,
      message: 'Server error during admin authentication.',
    });
  }
});

// GET /api/auth/me (Check token validity)
router.get('/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'No authorization token provided.',
    });
  }

  try {
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });

    if (!isValidObjectId(decoded.id)) {
      return res.status(401).json({
        success: false,
        statusCode: 401,
        code: 'INVALID_TOKEN',
        message: 'Invalid authorization token. Please log in again.',
      });
    }

    const admin = await prisma.admin.findUnique({
      where: { id: decoded.id },
      select: { id: true, username: true, role: true, createdAt: true },
    });

    if (!admin) {
      return res.status(404).json({
        success: false,
        statusCode: 404,
        message: 'Admin account not found in database.',
      });
    }

    res.status(200).json({
      success: true,
      statusCode: 200,
      admin,
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        statusCode: 401,
        code: 'TOKEN_EXPIRED',
        message: 'Session has expired. Please log in again.',
      });
    }
    return res.status(401).json({
      success: false,
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Invalid authorization token.',
    });
  }
});

export default router;
