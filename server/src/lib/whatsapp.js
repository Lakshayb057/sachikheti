import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  initAuthCreds,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import prisma from '../prisma.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUTH_DIR = path.join(__dirname, '../../baileys_auth');
const logger = pino({ level: process.env.NODE_ENV === 'production' ? 'warn' : 'silent' });

// ==========================================
// SINGLE-DEVICE BAILEYS SESSION MANAGER (MONGODB PERSISTED)
// ==========================================
// Stores Baileys credentials and signal keys in MongoDB (WhatsAppAuth collection)
// so sessions survive Render/cloud restarts and ephemeral filesystem wipes.

let sock = null;
let connectionStatus = 'DISCONNECTED'; // 'DISCONNECTED' | 'CONNECTING' | 'SCAN_QR' | 'CONNECTED'
let currentQr = null;
let qrGeneratedAt = null;
let connectedUser = null;
let lastSyncedAt = null;
let lastError = null;
let lastDisconnectCode = null;
let hasSavedSession = false;
let ioInstance = null;
let reconnectTimer = null;
let isInitializing = false;
let connectionAttempts = 0;

export const setWhatsAppIO = (io) => {
  ioInstance = io;
};

const notifyStatus = () => {
  if (ioInstance) {
    try {
      ioInstance.emit('whatsapp:status', getWhatsAppStatus());
    } catch (err) {
      console.warn('[WhatsApp Service] Socket broadcast error:', err.message);
    }
  }
};

export const getWhatsAppStatus = () => {
  const isOnline = Boolean(sock && connectionStatus === 'CONNECTED');
  return {
    status: connectionStatus,
    qr: currentQr,
    qrGeneratedAt,
    user: connectedUser,
    isOnline,
    lastError,
    lastDisconnectCode,
    lastSyncedAt: lastSyncedAt || (isOnline ? new Date().toISOString() : null),
    sessionMode: 'SINGLE_ACTIVE_DEVICE_MONGODB',
    hasAuthFolder: hasSavedSession,
    timestamp: new Date().toISOString(),
  };
};

// MongoDB-backed Baileys auth state adapter
async function useMongoAuthState() {
  const readData = async (key) => {
    try {
      const row = await prisma.whatsAppAuth.findUnique({ where: { key } });
      if (!row?.data) return null;
      return JSON.parse(row.data, BufferJSON.reviver);
    } catch (err) {
      console.warn(`[WhatsApp MongoAuth] Read error for ${key}:`, err.message);
      return null;
    }
  };

  const writeData = async (key, value) => {
    try {
      const serialized = JSON.stringify(value, BufferJSON.replacer);
      await prisma.whatsAppAuth.upsert({
        where: { key },
        update: { data: serialized },
        create: { key, data: serialized },
      });
    } catch (err) {
      console.warn(`[WhatsApp MongoAuth] Write error for ${key}:`, err.message);
    }
  };

  const removeData = async (key) => {
    try {
      await prisma.whatsAppAuth.deleteMany({ where: { key } });
    } catch (err) {
      console.warn(`[WhatsApp MongoAuth] Delete error for ${key}:`, err.message);
    }
  };

  const creds = (await readData('creds')) || initAuthCreds();
  hasSavedSession = Boolean(creds?.registered);

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          const keysToFetch = ids.map((id) => `${type}-${id}`);
          try {
            const rows = await prisma.whatsAppAuth.findMany({
              where: { key: { in: keysToFetch } },
            });
            const map = new Map(rows.map((r) => [r.key, r.data]));
            for (const id of ids) {
              const raw = map.get(`${type}-${id}`);
              if (raw) {
                data[id] = JSON.parse(raw, BufferJSON.reviver);
              }
            }
          } catch (err) {
            console.warn(`[WhatsApp MongoAuth] Batch key read error (${type}):`, err.message);
          }
          return data;
        },
        set: async (data) => {
          const ops = [];
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category])) {
              const value = data[category][id];
              const key = `${category}-${id}`;
              ops.push(value ? writeData(key, value) : removeData(key));
            }
          }
          await Promise.all(ops);
        },
      },
    },
    saveCreds: async () => {
      hasSavedSession = true;
      await writeData('creds', creds);
    },
  };
}

const teardownExistingSocket = async (closeSession = true) => {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  if (sock) {
    try {
      sock.ev?.removeAllListeners('connection.update');
      sock.ev?.removeAllListeners('creds.update');
    } catch (e) {}

    if (closeSession) {
      try {
        sock.ws?.close();
      } catch (e) {}
      try {
        sock.end(new Error('Session closed for single-device enforcement'));
      } catch (e) {}
    }
    sock = null;
  }
};

const wipeAuthStorage = async () => {
  hasSavedSession = false;
  try {
    await prisma.whatsAppAuth.deleteMany({});
  } catch (e) {
    console.warn('[WhatsApp Service] MongoDB auth cleanup warning:', e.message);
  }
  if (fs.existsSync(AUTH_DIR)) {
    try {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    } catch (e) {}
  }
};

/**
 * Automatically resume WhatsApp session on server boot if credentials exist in MongoDB.
 */
export const resumeWhatsAppIfSaved = async () => {
  try {
    const credsRow = await prisma.whatsAppAuth.findUnique({ where: { key: 'creds' } });
    if (credsRow) {
      hasSavedSession = true;
      console.log('[WhatsApp MongoDB] Found saved session credentials. Auto-resuming...');
      await initWhatsApp(false);
    }
  } catch (err) {
    console.warn('[WhatsApp MongoDB] Auto-resume skipped:', err.message);
  }
};

/**
 * Initialize single active WhatsApp session
 * @param {boolean} forceNew - If true, wipes credentials and requests fresh QR
 */
export const initWhatsApp = async (forceNew = false) => {
  if (isInitializing) {
    return getWhatsAppStatus();
  }

  isInitializing = true;
  lastError = null;

  try {
    if (forceNew) {
      await teardownExistingSocket(true);
      await wipeAuthStorage();
      connectionStatus = 'DISCONNECTED';
      currentQr = null;
      connectedUser = null;
    }

    if (sock && connectionStatus === 'CONNECTED') {
      lastSyncedAt = new Date().toISOString();
      notifyStatus();
      isInitializing = false;
      return getWhatsAppStatus();
    }

    await teardownExistingSocket(true);

    connectionStatus = 'CONNECTING';
    currentQr = null;
    notifyStatus();

    const { state, saveCreds } = await useMongoAuthState();

    // Fetch latest WA Web protocol version so production WhatsApp servers don't reject stale handshakes
    let version;
    try {
      const versionInfo = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Version lookup timeout')), 5000)),
      ]);
      version = versionInfo?.version;
      if (version) {
        console.log(`[WhatsApp Single-Session] Using WA Web version ${version.join('.')}`);
      }
    } catch (verErr) {
      console.warn('[WhatsApp Single-Session] Version lookup fallback:', verErr.message);
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      logger,
      printQRInTerminal: false,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      defaultQueryTimeoutMs: 60000,
      connectTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          currentQr = await QRCode.toDataURL(qr, {
            margin: 2,
            scale: 7,
            color: { dark: '#0A3E22', light: '#FFFFFF' },
          });
          qrGeneratedAt = new Date().toISOString();
          connectionStatus = 'SCAN_QR';
          lastError = null;
          console.log('[WhatsApp Single-Session] New QR code generated for admin scan');
          notifyStatus();
        } catch (qrErr) {
          console.error('[WhatsApp Single-Session] QR generation error:', qrErr);
        }
      }

      if (connection === 'open') {
        connectionStatus = 'CONNECTED';
        currentQr = null;
        qrGeneratedAt = null;
        connectionAttempts = 0;
        lastError = null;
        lastDisconnectCode = null;
        hasSavedSession = true;
        lastSyncedAt = new Date().toISOString();

        const phone = sock.user?.id ? sock.user.id.split(':')[0] : '';
        connectedUser = {
          id: sock.user?.id,
          name: sock.user?.name || 'SachiKheti Admin Store',
          phone,
          platform: 'Baileys Multi-Device (MongoDB Persisted Session)',
        };

        console.log(`[WhatsApp Single-Session] Connection opened successfully. Verified as +${phone}`);
        notifyStatus();
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reasonMessage = lastDisconnect?.error?.message || 'Connection closed';
        lastDisconnectCode = statusCode || null;
        lastError = reasonMessage;

        const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;

        console.log(
          `[WhatsApp Single-Session] Connection closed (code: ${statusCode}, reason: ${reasonMessage}). LoggedOut: ${isLoggedOut}`
        );

        if (isLoggedOut) {
          connectionStatus = 'DISCONNECTED';
          currentQr = null;
          qrGeneratedAt = null;
          connectedUser = null;
          sock = null;
          await wipeAuthStorage();
          notifyStatus();
        } else {
          connectionStatus = 'CONNECTING';
          notifyStatus();

          clearTimeout(reconnectTimer);
          if (isRestartRequired) {
            // 515 Restart Required always fires right after QR pairing; reconnect immediately
            connectionAttempts = 0;
            reconnectTimer = setTimeout(() => {
              initWhatsApp(false).catch((err) =>
                console.error('[WhatsApp Restart Error]:', err.message)
              );
            }, 300);
          } else {
            connectionAttempts++;
            const delay = Math.min(connectionAttempts * 2000, 15000);
            reconnectTimer = setTimeout(() => {
              initWhatsApp(false).catch((err) =>
                console.error('[WhatsApp Reconnect Error]:', err.message)
              );
            }, delay);
          }
        }
      }
    });

    isInitializing = false;
    return getWhatsAppStatus();
  } catch (error) {
    console.error('[WhatsApp Single-Session Init Error]:', error);
    lastError = error.message;
    connectionStatus = 'DISCONNECTED';
    currentQr = null;
    isInitializing = false;
    notifyStatus();
    throw error;
  }
};

export const syncWhatsApp = async () => {
  lastSyncedAt = new Date().toISOString();

  if (!sock) {
    const credsRow = await prisma.whatsAppAuth.findUnique({ where: { key: 'creds' } }).catch(() => null);
    if (credsRow) {
      hasSavedSession = true;
      await initWhatsApp(false);
    } else {
      connectionStatus = 'DISCONNECTED';
    }
  } else {
    const isWsOpen = sock.ws?.readyState === 1;
    if (isWsOpen && sock.user) {
      connectionStatus = 'CONNECTED';
      const phone = sock.user.id ? sock.user.id.split(':')[0] : '';
      connectedUser = {
        id: sock.user.id,
        name: sock.user.name || 'SachiKheti Admin Store',
        phone,
        platform: 'Baileys Multi-Device (MongoDB Persisted Session)',
      };
    } else if (!isWsOpen && connectionStatus === 'CONNECTED') {
      connectionStatus = 'CONNECTING';
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => initWhatsApp(false), 1000);
    }
  }

  notifyStatus();
  return {
    success: true,
    message: 'WhatsApp session synchronized with server',
    ...getWhatsAppStatus(),
  };
};

export const resetWhatsApp = async () => {
  console.log('[WhatsApp Single-Session] Performing complete hard reset...');
  await teardownExistingSocket(true);
  await wipeAuthStorage();
  connectionStatus = 'DISCONNECTED';
  currentQr = null;
  qrGeneratedAt = null;
  connectedUser = null;
  lastSyncedAt = null;
  lastError = null;
  lastDisconnectCode = null;
  connectionAttempts = 0;
  notifyStatus();

  const freshStatus = await initWhatsApp(false);
  return {
    success: true,
    message: 'Session hard reset complete. Fresh QR code generated.',
    ...freshStatus,
  };
};

export const disconnectWhatsApp = async () => {
  console.log('[WhatsApp Single-Session] Disconnecting session...');
  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  if (sock) {
    try {
      await sock.logout();
    } catch (e) {}
    try {
      sock.end();
    } catch (e) {}
    sock = null;
  }

  await wipeAuthStorage();
  connectionStatus = 'DISCONNECTED';
  currentQr = null;
  qrGeneratedAt = null;
  connectedUser = null;
  lastSyncedAt = null;
  lastError = null;
  lastDisconnectCode = null;
  connectionAttempts = 0;

  notifyStatus();
  return {
    success: true,
    message: 'WhatsApp session disconnected and device unlinked successfully.',
    ...getWhatsAppStatus(),
  };
};

export const sendWhatsAppMessage = async (rawPhone, messageText) => {
  if (!rawPhone || !messageText) {
    throw new Error('Phone number and message text are required');
  }

  let cleanPhone = String(rawPhone).replace(/[^0-9]/g, '');
  if (cleanPhone.length === 10) {
    cleanPhone = `91${cleanPhone}`;
  }

  const jid = `${cleanPhone}@s.whatsapp.net`;
  const fallbackUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`;

  if (!sock || connectionStatus !== 'CONNECTED') {
    return {
      success: false,
      connected: false,
      fallbackUrl,
      message: 'Baileys WhatsApp is not currently connected. You can use the direct WhatsApp link to send.',
    };
  }

  try {
    const sent = await sock.sendMessage(jid, { text: messageText });
    lastSyncedAt = new Date().toISOString();
    return {
      success: true,
      connected: true,
      messageId: sent?.key?.id,
      phone: cleanPhone,
    };
  } catch (err) {
    console.error(`[WhatsApp Single-Session Send Error to ${cleanPhone}]:`, err);
    return {
      success: false,
      connected: true,
      error: err.message,
      fallbackUrl,
      message: `Failed to deliver via Baileys (${err.message}). Fallback to WhatsApp link.`,
    };
  }
};

export const sendWhatsAppDocument = async (rawPhone, pdfBuffer, fileName, captionText) => {
  if (!rawPhone || !pdfBuffer) {
    throw new Error('Phone number and PDF document buffer are required');
  }

  let cleanPhone = String(rawPhone).replace(/[^0-9]/g, '');
  if (cleanPhone.length === 10) {
    cleanPhone = `91${cleanPhone}`;
  }

  const jid = `${cleanPhone}@s.whatsapp.net`;
  const fallbackUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(captionText || 'Official SachiKheti PDF Bill')}`;

  if (!sock || connectionStatus !== 'CONNECTED') {
    return {
      success: false,
      connected: false,
      fallbackUrl,
      message: 'Baileys WhatsApp is not currently connected. Please connect from Settings > WhatsApp Baileys.',
    };
  }

  try {
    const sent = await sock.sendMessage(jid, {
      document: pdfBuffer,
      mimetype: 'application/pdf',
      fileName: fileName || `SachiKheti_Invoice_${Date.now()}.pdf`,
      caption: captionText || '🌾 *SachiKheti (LFPC Ltd.)* - Official PDF Bill',
    });
    lastSyncedAt = new Date().toISOString();
    return {
      success: true,
      connected: true,
      messageId: sent?.key?.id,
      phone: cleanPhone,
      fileName,
    };
  } catch (err) {
    console.error(`[WhatsApp Document Send Error to ${cleanPhone}]:`, err);
    return {
      success: false,
      connected: true,
      error: err.message,
      fallbackUrl,
      message: `Failed to send PDF document via Baileys (${err.message}).`,
    };
  }
};
