import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import prisma from '../prisma.js';
import { requireAdmin } from '../middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SETTINGS_FILE = path.join(__dirname, '../../data/store-settings.json');

export const defaultBillDesign = {
  companyName: 'LAMMA FARMER PRODUCER COMPANY LIMITED',
  brandName: 'ਸੱਚੀ ਖੇਤੀ | SachiKheti (LFPC Ltd.)',
  tagline: 'Direct Farmer Prosperity • Certified Natural Produce & Farm Machinery',
  cin: 'U01611PB2025PTC066073',
  pan: 'AAGCL5404L',
  tan: 'JLDL01772B',
  gstin: '03AAGCL5404L1Z5',
  address: 'VPO Kamalpura, Near Kalgidhar Stadium Jagraon, Kamalpura, Ludhiana - 142030, Punjab',
  phone: '+91 8360253372',
  email: 'support@sachikheti.com',
  billTitle: 'TAX INVOICE / CASH MEMO',
  accentColor: '#15733E', // Forest Green
  themeName: 'forest',
  showLogo: true,
  showSignature: true,
  hiddenFields: {},
  customFields: [],
  termsNotes: '1. Certified direct farm produce & agricultural machinery custom hiring.\n2. Goods once delivered are verified fresh.\n3. Thank you for supporting indigenous farmers!',
  authorizedSignatoryTitle: 'Authorized Signatory (Lamma Farmer Producer Company Limited)',

  // Rental & Custom Hiring Configuration
  rentalBillTitle: 'AGRICULTURAL MACHINERY CUSTOM HIRING & RENTAL AGREEMENT',
  defaultRentalTenure: '1 Acre',
  defaultPenaltyPerHour: 250, // ₹250 per extra hour
  defaultPenaltyPerAcre: 500, // ₹500 per extra acre
  defaultGracePeriod: '1 Hour',
  defaultSecurityDeposit: 0,
  rentalTermsNotes: '1. Machinery is delivered in verified operational condition.\n2. Overdue usage beyond tenure incurs penalty at agreed rates.\n3. Fuel/Diesel & routine operational care is the responsibility of the hirer unless specified.\n4. Hirer is responsible for accidental damage caused by negligence.'
};

export const defaultPaymentGateway = {
  razorpayEnabled: false,
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: '',
};

export const defaultStoreContact = {
  phone: '8360253372',
  displayPhone: '+91 8360253372',
  whatsappNumber: '8360253372',
  email: 'support@sachikheti.com',
  address: 'VPO Kamalpura, Near Kalgidhar Stadium Jagraon, Kamalpura, Ludhiana - 142030, Punjab',
  facebookUrl: 'https://www.facebook.com/share/1XymBg6n78/?mibextid=wwXIfr',
  instagramUrl: 'https://www.instagram.com/sachi_kheti?evlk=MWJuaXc1MGk4NGo3aw%3D%3D&utm_source=qr',
};

const readLocalSettingsFile = () => {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
      return JSON.parse(raw) || {};
    }
  } catch (err) {
    console.warn('[Settings] Failed to read local settings file, using defaults:', err.message);
  }
  return {};
};

const writeLocalSettingsFile = (cache) => {
  try {
    const dir = path.dirname(SETTINGS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(cache, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[Settings] Could not write local backup settings file:', err.message);
  }
};

// In-memory cache initialized synchronously from local JSON + defaults, synced with MongoDB
const initialFileData = readLocalSettingsFile();
const settingsCache = {
  billDesign: { ...defaultBillDesign, ...(initialFileData.billDesign || {}) },
  paymentGateway: { ...defaultPaymentGateway, ...(initialFileData.paymentGateway || {}) },
  contact: { ...defaultStoreContact, ...(initialFileData.contact || {}) },
};

let initPromise = null;

/**
 * Load settings from MongoDB StoreSetting collection and seed any missing defaults.
 */
export const initStoreSettings = () => {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const records = await prisma.storeSetting.findMany();
      const byKey = Object.fromEntries(records.map((r) => [r.key, r.value]));

      const defaultsByKey = {
        billDesign: settingsCache.billDesign,
        paymentGateway: settingsCache.paymentGateway,
        contact: settingsCache.contact,
      };

      for (const [key, fallbackVal] of Object.entries(defaultsByKey)) {
        if (byKey[key] && typeof byKey[key] === 'object') {
          if (key === 'billDesign') {
            settingsCache.billDesign = { ...defaultBillDesign, ...byKey[key] };
          } else if (key === 'paymentGateway') {
            settingsCache.paymentGateway = { ...defaultPaymentGateway, ...byKey[key] };
          } else if (key === 'contact') {
            settingsCache.contact = { ...defaultStoreContact, ...byKey[key] };
          }
        } else {
          await prisma.storeSetting.upsert({
            where: { key },
            update: { value: fallbackVal },
            create: { key, value: fallbackVal },
          });
        }
      }
    } catch (err) {
      console.warn('[Settings] MongoDB settings sync warning (using cache/defaults):', err.message);
      initPromise = null; // allow retry on next request if DB was temporarily warming up
    }
  })();

  return initPromise;
};

export const getStoreContact = () => settingsCache.contact;

export const saveStoreContact = async (contactData) => {
  await initStoreSettings();
  settingsCache.contact = {
    ...defaultStoreContact,
    ...settingsCache.contact,
    ...contactData,
  };
  await prisma.storeSetting.upsert({
    where: { key: 'contact' },
    update: { value: settingsCache.contact },
    create: { key: 'contact', value: settingsCache.contact },
  });
  writeLocalSettingsFile(settingsCache);
  return settingsCache.contact;
};

export const getStoreBillDesign = () => settingsCache.billDesign;

const saveBillDesign = async (billDesignData) => {
  await initStoreSettings();
  settingsCache.billDesign = {
    ...defaultBillDesign,
    ...settingsCache.billDesign,
    ...billDesignData,
  };
  await prisma.storeSetting.upsert({
    where: { key: 'billDesign' },
    update: { value: settingsCache.billDesign },
    create: { key: 'billDesign', value: settingsCache.billDesign },
  });
  writeLocalSettingsFile(settingsCache);
  return settingsCache.billDesign;
};

export const getPaymentGatewaySettings = () => settingsCache.paymentGateway;

export const savePaymentGatewaySettings = async (gatewayData) => {
  await initStoreSettings();
  const existing = settingsCache.paymentGateway || defaultPaymentGateway;
  const keySecretToSave = gatewayData.razorpayKeySecret && gatewayData.razorpayKeySecret.trim() !== ''
    ? gatewayData.razorpayKeySecret.trim()
    : (existing.razorpayKeySecret || process.env.RAZORPAY_KEY_SECRET || '');

  settingsCache.paymentGateway = {
    ...defaultPaymentGateway,
    ...existing,
    ...gatewayData,
    razorpayKeySecret: keySecretToSave,
    razorpayEnabled: Boolean(gatewayData.razorpayEnabled),
  };
  await prisma.storeSetting.upsert({
    where: { key: 'paymentGateway' },
    update: { value: settingsCache.paymentGateway },
    create: { key: 'paymentGateway', value: settingsCache.paymentGateway },
  });
  writeLocalSettingsFile(settingsCache);
  return settingsCache.paymentGateway;
};

const router = express.Router();

// GET /api/settings/bill-design
router.get('/bill-design', async (req, res) => {
  await initStoreSettings();
  res.json({ success: true, data: getStoreBillDesign() });
});

// PUT /api/settings/bill-design
router.put('/bill-design', requireAdmin, async (req, res) => {
  try {
    const updated = await saveBillDesign(req.body);
    const io = req.app.get('io');
    if (io) {
      io.emit('settings:bill-design-updated', updated);
    }
    res.json({ success: true, data: updated, message: 'Bill design template saved successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/payment-gateway
router.get('/payment-gateway', async (req, res) => {
  await initStoreSettings();
  const settings = getPaymentGatewaySettings();
  res.json({
    success: true,
    data: {
      razorpayEnabled: Boolean(settings.razorpayEnabled),
      razorpayKeyId: settings.razorpayKeyId || '',
      hasKeySecret: Boolean(settings.razorpayKeySecret && settings.razorpayKeySecret.trim()),
      razorpayWebhookSecret: settings.razorpayWebhookSecret || '',
    },
  });
});

// PUT /api/settings/payment-gateway (Admin only)
router.put('/payment-gateway', requireAdmin, async (req, res) => {
  try {
    await initStoreSettings();
    const { razorpayEnabled, razorpayKeyId, razorpayKeySecret, razorpayWebhookSecret } = req.body;

    if (razorpayEnabled) {
      if (!razorpayKeyId || !razorpayKeyId.trim()) {
        return res.status(400).json({ success: false, message: 'Razorpay Key ID is required to enable online payments.' });
      }
      const existing = getPaymentGatewaySettings();
      const hasSecret = (razorpayKeySecret && razorpayKeySecret.trim()) || (existing.razorpayKeySecret && existing.razorpayKeySecret.trim());
      if (!hasSecret) {
        return res.status(400).json({ success: false, message: 'Razorpay Key Secret is required to enable online payments.' });
      }
    }

    const updated = await savePaymentGatewaySettings({
      razorpayEnabled,
      razorpayKeyId: (razorpayKeyId || '').trim(),
      razorpayKeySecret: (razorpayKeySecret || '').trim(),
      razorpayWebhookSecret: (razorpayWebhookSecret || '').trim(),
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('settings:payment-gateway-updated', {
        razorpayEnabled: updated.razorpayEnabled,
        razorpayKeyId: updated.razorpayEnabled ? updated.razorpayKeyId : '',
      });
    }

    res.json({
      success: true,
      message: updated.razorpayEnabled
        ? '✓ Razorpay Payment Gateway activated successfully!'
        : '✓ Online payments disabled. Store will operate in Cash on Delivery mode.',
      data: {
        razorpayEnabled: updated.razorpayEnabled,
        razorpayKeyId: updated.razorpayKeyId,
        hasKeySecret: Boolean(updated.razorpayKeySecret),
        razorpayWebhookSecret: updated.razorpayWebhookSecret,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/contact (Public)
router.get('/contact', async (req, res) => {
  await initStoreSettings();
  res.json({ success: true, data: getStoreContact() });
});

// PUT /api/settings/contact (Admin only)
router.put('/contact', requireAdmin, async (req, res) => {
  try {
    const updated = await saveStoreContact(req.body);
    const io = req.app.get('io');
    if (io) {
      io.emit('settings:contact-updated', updated);
    }
    res.json({
      success: true,
      message: '✓ Store contact details & social links updated successfully!',
      data: updated,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

export default router;
