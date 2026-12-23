/**
 * Security middleware: HTTP hardening headers, NoSQL/prototype-pollution sanitization,
 * multi-tier IP rate limiting, and account-level brute-force lockout.
 */

const rateStores = new Map();

// Periodic cleanup of expired rate-limit entries every 5 minutes
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [storeKey, store] of rateStores.entries()) {
    for (const [clientKey, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(clientKey);
      }
    }
    if (store.size === 0) {
      rateStores.delete(storeKey);
    }
  }
}, 5 * 60 * 1000);
if (cleanupTimer.unref) cleanupTimer.unref();

export function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 100,
  keyPrefix = 'global',
  message = 'Too many requests. Please try again later.',
}) {
  const store = new Map();
  rateStores.set(keyPrefix, store);

  return (req, res, next) => {
    const ip = getClientIp(req);
    const now = Date.now();
    let entry = store.get(ip);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(ip, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        statusCode: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: retryAfterSec,
        message,
      });
    }

    next();
  };
}

export const globalApiLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 300,
  keyPrefix: 'api_global',
  message: 'Too many API requests from this IP. Please slow down.',
});

export const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: 'admin_login',
  message: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

export const orderPaymentLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyPrefix: 'order_payment',
  message: 'Too many order or payment requests. Please wait a few minutes.',
});

export const uploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: 'admin_upload',
  message: 'Upload rate limit exceeded. Please try again shortly.',
});

// Account-level brute-force lockout (5 consecutive failed attempts -> 15 min lock)
const accountFailures = new Map();
const MAX_ACCOUNT_FAILURES = 5;
const ACCOUNT_LOCK_MS = 15 * 60 * 1000;

export function checkAccountLock(username) {
  const key = String(username || '').trim().toLowerCase();
  const entry = accountFailures.get(key);
  if (!entry) return { locked: false, retryAfterSeconds: 0 };

  const now = Date.now();
  if (entry.lockedUntil && entry.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
    };
  }
  if (entry.lockedUntil && entry.lockedUntil <= now) {
    accountFailures.delete(key);
  }
  return { locked: false, retryAfterSeconds: 0 };
}

export function recordFailedLogin(username) {
  const key = String(username || '').trim().toLowerCase();
  if (!key) return;
  const entry = accountFailures.get(key) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_ACCOUNT_FAILURES) {
    entry.lockedUntil = Date.now() + ACCOUNT_LOCK_MS;
  }
  accountFailures.set(key, entry);
}

export function clearFailedLogins(username) {
  const key = String(username || '').trim().toLowerCase();
  accountFailures.delete(key);
}

// Strip NoSQL operator keys ($...) and prototype pollution keys (__proto__, constructor, prototype)
function sanitizeValue(val, depth = 0) {
  if (depth > 12 || val === null || typeof val !== 'object') {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item, depth + 1));
  }
  const clean = {};
  for (const [k, v] of Object.entries(val)) {
    if (k.startsWith('$') || k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue;
    }
    clean[k] = sanitizeValue(v, depth + 1);
  }
  return clean;
}

export function sanitizeInputs(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    const cleanQuery = sanitizeValue(req.query);
    for (const key of Object.keys(req.query)) {
      if (!(key in cleanQuery)) {
        delete req.query[key];
      }
    }
  }
  next();
}

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' wss: ws: https://*.supabase.co https://api.razorpay.com https://lumberjack.razorpay.com; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none';"
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}
