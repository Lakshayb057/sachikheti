import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import http from 'http';
import zlib from 'zlib';
import { Server as SocketIOServer } from 'socket.io';
import { fileURLToPath } from 'url';

import prisma from './prisma.js';
import authRouter from './routes/auth.js';
import categoriesRouter from './routes/categories.js';
import productsRouter from './routes/products.js';
import ordersRouter from './routes/orders.js';
import paymentRouter from './routes/payment.js';
import bannersRouter from './routes/banners.js';
import uploadRouter from './routes/upload.js';
import metricsRouter from './routes/metrics.js';
import whatsappRouter from './routes/whatsapp.js';
import settingsRouter, { initStoreSettings } from './routes/settings.js';
import leadersRouter from './routes/leaders.js';
import blogsRouter from './routes/blogs.js';
import { setWhatsAppIO, resumeWhatsAppIfSaved } from './lib/whatsapp.js';
import { securityHeaders, sanitizeInputs, globalApiLimiter } from './middleware/security.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Create HTTP server for Express and Socket.IO
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  },
  transports: ['polling', 'websocket'],
  allowEIO3: true,
  pingTimeout: 60000,
  pingInterval: 25000,
});

// Provide socket.io instance to all Express routes & services
app.set('io', io);
setWhatsAppIO(io);

io.on('connection', (socket) => {
  // Client connected
  socket.on('disconnect', () => {
    // Client disconnected
  });
});

// Lightweight gzip compression for JSON/JS/CSS/HTML responses
app.use((req, res, next) => {
  const acceptEncoding = req.headers['accept-encoding'] || '';
  if (!acceptEncoding.includes('gzip') || req.path.startsWith('/uploads')) {
    return next();
  }
  const origSend = res.send.bind(res);
  res.send = (body) => {
    if (res.headersSent || !body || res.getHeader('Content-Encoding')) {
      return origSend(body);
    }
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    if (buf.length < 1024) {
      return origSend(body);
    }
    const contentType = res.getHeader('Content-Type') || '';
    const isCompressible =
      typeof body === 'string' ||
      /json|text|javascript|css|svg|xml/i.test(String(contentType)) ||
      !contentType;
    if (!isCompressible) {
      return origSend(body);
    }
    zlib.gzip(buf, (err, compressed) => {
      if (err) return origSend(body);
      if (!contentType && typeof body === 'object' && !Buffer.isBuffer(body)) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return origSend(compressed);
    });
    return res;
  };
  next();
});

// Security headers, CORS, body parsing, input sanitization & global API rate limiting
app.use(securityHeaders);
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(sanitizeInputs);
app.use('/api', globalApiLimiter);

// Static upload file serving
const publicUploadsPath = path.join(__dirname, '../../client/public/uploads');
app.use('/uploads', express.static(publicUploadsPath, {
  maxAge: '7d',
  immutable: true,
}));

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/products', productsRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/payment/razorpay', paymentRouter);
app.use('/api/banners', bannersRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/admin/metrics', metricsRouter);
app.use('/api/whatsapp', whatsappRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/leaders', leadersRouter);
app.use('/api/blogs', blogsRouter);

// Health check endpoint (with MongoDB Atlas ping verification)
app.get('/api/health', async (req, res) => {
  let dbConnected = false;
  try {
    await prisma.$runCommandRaw({ ping: 1 });
    dbConnected = true;
  } catch (err) {
    console.warn('MongoDB health ping failed:', err.message);
  }

  res.status(dbConnected ? 200 : 503).json({
    status: dbConnected ? 'ok' : 'degraded',
    statusCode: dbConnected ? 200 : 503,
    service: 'SachiKheti API (LFPC)',
    database: 'mongodb',
    dbConnected,
    time: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// Serve frontend build with long-term immutable caching for hashed assets
const clientDistPath = path.join(__dirname, '../../client/dist');
app.use('/assets', express.static(path.join(clientDistPath, 'assets'), {
  maxAge: '365d',
  immutable: true,
}));
app.use(express.static(clientDistPath, {
  maxAge: '1h',
}));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
    return next();
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(clientDistPath, 'index.html'), (err) => {
    if (err) {
      res.status(200).send('SachiKheti API server is operational. Client bundle not built yet.');
    }
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({
    success: false,
    statusCode: 500,
    message: err.message || 'Internal server error occurred.',
  });
});

// Initialize MongoDB connection, store settings & saved WhatsApp session on startup
prisma.$connect()
  .then(async () => {
    console.log('🍃 Connected to MongoDB Atlas database.');
    await initStoreSettings();
    await resumeWhatsAppIfSaved();
  })
  .catch((err) => {
    console.error('⚠️ Initial MongoDB connection warning:', err.message);
  });

server.listen(PORT, () => {
  console.log(`🌾 SachiKheti backend running on http://localhost:${PORT}`);
  console.log(`📡 WebSocket IO active on ws://localhost:${PORT}`);
  console.log(`📡 Health check: http://localhost:${PORT}/api/health`);
});
