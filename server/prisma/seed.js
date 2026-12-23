import argon2 from 'argon2';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import prisma from '../src/prisma.js';
import { defaultBillDesign, defaultPaymentGateway, defaultStoreContact } from '../src/routes/settings.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  console.log('🌱 Starting SachiKheti MongoDB database seed...');

  // 1. Create or update Superadmin using Argon2id
  const adminUsername = process.env.ADMIN_USERNAME || 'SachiKhetiAdmin';
  const adminPassword = process.env.ADMIN_PASSWORD || 'Sachi@Kheti123';
  const passwordHash = await argon2.hash(adminPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  const admin = await prisma.admin.upsert({
    where: { username: adminUsername },
    update: { passwordHash, role: 'SUPERADMIN' },
    create: {
      username: adminUsername,
      passwordHash,
      role: 'SUPERADMIN',
    },
  });
  console.log(`✅ Superadmin initialized: ${admin.username}`);

  // Categories and Products are managed dynamically by the Admin in MongoDB (no hardcoded catalog seed).
  // Banners
  const existingBanner = await prisma.banner.findFirst();
  if (!existingBanner) {
    await prisma.banner.create({
      data: {
        title: '🌾 SachiKheti Festive Harvest Offer',
        message: 'Get 10% off on Pure Desi Ghee & Pinnis using code SACHI10! WhatsApp Direct Delivery available.',
        isActive: true,
      },
    });
  }
  console.log('✅ Banners ready.');

  // 5. Store Settings (persisted in MongoDB so Render deployments keep config)
  let localSettings = {};
  const settingsPath = path.join(__dirname, '../data/store-settings.json');
  if (fs.existsSync(settingsPath)) {
    try {
      localSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) || {};
    } catch {
      localSettings = {};
    }
  }

  const settingSeedMap = {
    billDesign: { ...defaultBillDesign, ...(localSettings.billDesign || {}) },
    paymentGateway: { ...defaultPaymentGateway, ...(localSettings.paymentGateway || {}) },
    contact: { ...defaultStoreContact, ...(localSettings.contact || {}) },
  };

  for (const [key, val] of Object.entries(settingSeedMap)) {
    const existingSetting = await prisma.storeSetting.findUnique({ where: { key } });
    if (!existingSetting) {
      await prisma.storeSetting.create({
        data: { key, value: val },
      });
    }
  }
  console.log('✅ Store settings ready.');

  // 6. Default Leaders (only seed if empty so admin edits/deletes persist)
  const existingLeadersCount = await prisma.leader.count();
  if (existingLeadersCount === 0) {
    await prisma.leader.createMany({
      data: [
        {
          name: 'Paramjit Singh',
          designation: 'MANAGING DIRECTOR',
          company: 'Lamma Farmer Producer Co. Ltd.',
          badge: 'Executive Leadership',
          description: 'Spearheading farmer producer governance, strategic operations, and visionary leadership for LFPC.',
          imageUrl: '/assets/directors/paramjit-singh.jpg',
          displayOrder: 1,
          isActive: true,
        },
        {
          name: 'Virpal Kaur',
          designation: 'HEAD OF OPERATIONS',
          company: 'Lamma Farmer Producer Co. Ltd.',
          badge: 'Operations & Quality',
          description: 'Directing authentic Vedic Bilona processing, cold-press oil extraction, and strict batch hygiene standards.',
          imageUrl: '/assets/directors/virpal-kaur.jpg',
          displayOrder: 2,
          isActive: true,
        },
        {
          name: 'Malkit Singh',
          designation: 'PROCUREMENT HEAD',
          company: 'Lamma Farmer Producer Co. Ltd.',
          badge: 'Farm-Gate Sourcing',
          description: 'Leading grassroots farm-gate procurement, fair farmer compensations, and pure organic crop aggregation.',
          imageUrl: '/assets/directors/malkit-singh.jpg',
          displayOrder: 3,
          isActive: true,
        },
        {
          name: 'Harinder Singh Dhillon',
          designation: 'HEAD OF MARKETING & SALES',
          company: 'Lamma Farmer Producer Co. Ltd.',
          badge: 'Marketing & Reach',
          description: 'Expanding direct farm-to-consumer reach, modern digital channels, and transparent marketplace trust.',
          imageUrl: '/assets/directors/harinder-singh-dhillon.jpg',
          displayOrder: 4,
          isActive: true,
        },
        {
          name: 'Kamaljeet Kaur Dhillon',
          designation: 'DIRECTOR',
          company: 'Lamma Farmer Producer Co. Ltd.',
          badge: 'Board Director',
          description: 'Championing rural women farmer entrepreneurship, sustainable farming practices, and community welfare.',
          imageUrl: '/assets/directors/kamaljeet-kaur-dhillon.jpg',
          displayOrder: 5,
          isActive: true,
        },
      ],
    });
  }
  console.log('✅ Leaders ready.');

  // 7. Default Blogs (only seed if empty so admin edits/deletes persist)
  const existingBlogsCount = await prisma.blog.count();
  if (existingBlogsCount === 0) {
    await prisma.blog.createMany({
      data: [
        {
          title: 'The Vedic Bilona Ghee Method: Why Ancestral Curd-Churning Outperforms Industrial Butter Oil',
          slug: 'vedic-bilona-ghee-method',
          category: 'Vedic Dairy',
          author: 'Paramjit Singh (Managing Director)',
          publishedDate: 'November 15, 2026',
          readTime: '5 min read',
          summary: 'Discover how slow curd-to-butter churning preserves fat-soluble vitamins (A, D, E, K), CLA, and short-chain butyric acid while industrial cream heating destroys vital micronutrients.',
          imageUrl: '/assets/brand/sachi-kheti-logo-full.jpg',
          isPublished: true,
          content: `<h3>The Heritage of True Vedic Bilona Churning</h3><p>In modern supermarket dairy aisles, over 95% of commercial "desi ghee" is actually factory-processed butter oil manufactured by boiling leftover dairy cream at high temperatures using chemical emulsifiers and artificial flavor enhancers. This shortcut destroys delicate conjugated linoleic acid (CLA) and enzymes.</p><h4>The 5 Sacred Steps of LFPC Bilona Ghee:</h4><ul><li><strong>Step 1: Grass-Fed Desi Cow Milk:</strong> Sourced only from ethically treated, indigenous pasture-grazed cattle.</li><li><strong>Step 2: Clay Pot Simmering:</strong> Fresh milk is boiled over slow, natural cow dung embers in earthenware.</li><li><strong>Step 3: Overnight Curd Formation:</strong> Naturally cultured with ancestral microbial curd starters.</li><li><strong>Step 4: Bi-directional Wooden Bilona Churn:</strong> Hand-churned clockwise and counter-clockwise to gently separate pure makkhan (butter) without friction heat.</li><li><strong>Step 5: Golden Clarification:</strong> Slow-simmered until golden amber droplets emerge with natural nutty granulated texture.</li></ul><p>The result is a sacred superfood that nourishes gut flora, supports cognitive health, and balances digestion with absolute purity.</p>`,
        },
        {
          title: 'Regenerative Agriculture: How High-Potency Vermicompost Restores Depleted Farmlands',
          slug: 'regenerative-agriculture-vermicompost',
          category: 'Organic Soil Health',
          author: 'Virpal Kaur (Head of Operations)',
          publishedDate: 'November 10, 2026',
          readTime: '4 min read',
          summary: 'Decades of synthetic urea and chemical pesticides have hardened North Indian soils. Learn how Eisenia fetida vermicompost revitalizes microbial biodiversity and moisture retention.',
          imageUrl: '/assets/brand/sachi-kheti-emblem.jpg',
          isPublished: true,
          content: `<h3>Reviving India's Soil from the Root Up</h3><p>Continuous overuse of NPK chemical fertilizers has lowered soil organic carbon (SOC) levels in Punjab and Haryana to dangerous lows under 0.4%. Soil that cannot breathe cannot support nutrient-dense crops.</p><h4>Why LFPC Organic Vermicompost Makes the Difference:</h4><ul><li><strong>Eisenia Fetida Earthworm Bio-digestion:</strong> Cow manure enriched with agricultural crop residues digested slowly for 60 days.</li><li><strong>Multiplied Humic & Fulvic Acids:</strong> Naturally unlocks phosphorus and trace minerals locked in the soil crust.</li><li><strong>300% Higher Water Retention:</strong> Reduces irrigation frequency and shields crops against seasonal heat stress.</li><li><strong>100% Free of Weed Seeds and Heavy Metals:</strong> Fully cured, pre-screened, and lab-certified for organic growers.</li></ul>`,
        },
        {
          title: 'Direct-to-Farmer Prosperity: The Lamma Farmer Producer Company Story',
          slug: 'direct-to-farmer-prosperity-lfpc',
          category: 'Cooperative Movement',
          author: 'Harinder Singh Dhillon (Marketing & Sales)',
          publishedDate: 'November 04, 2026',
          readTime: '6 min read',
          summary: 'How collective aggregation, cold-chain infrastructure, and digital consumer distribution liberated over 400 smallholder farming families from local middleman debt cycles.',
          imageUrl: '/assets/brand/sachi-kheti-logo-full.jpg',
          isPublished: true,
          content: `<h3>Breaking the Cycle of Middleman Exploitation</h3><p>Historically, an Indian farmer receives barely 25 to 30 paise out of every rupee spent by urban households on dairy and produce. The rest is captured by layers of commission agents, storage speculators, and branding conglomerates.</p><p>By registering under <strong>Lamma Farmer Producer Company Limited (LFPC)</strong>, our rural member farmers pooled their acreage, established centralized cold-pressed oil extraction units, and launched <strong>SachiKheti</strong>. Today, 100% of purchase proceeds flow straight into verified farmer bank accounts, funding seed purchases, modern farm equipment, and children's education.</p>`,
        },
        {
          title: 'Cold-Pressed Wooden Kolhu Mustard Oil vs. Solvent-Extracted Refined Oils',
          slug: 'cold-pressed-mustard-oil-benefits',
          category: 'Healthy Fats',
          author: 'Malkit Singh (Procurement Head)',
          publishedDate: 'October 28, 2026',
          readTime: '4 min read',
          summary: 'Industrial refined oils use hexane solvents and 200°C bleaching that destroy cardiac health. Why traditional slow wooden-press kachi ghani oil is India’s healthiest cooking medium.',
          imageUrl: '/assets/brand/sachi-kheti-emblem.jpg',
          isPublished: true,
          content: `<h3>The Truth About Industrial Solvent Extraction</h3><p>Refined cooking oils are produced through petroleum-based hexane chemical baths, followed by high-heat deodorization and chemical degumming that strips all natural nutrients and introduces trans-fats.</p><h4>The Wooden Kolhu Advantage:</h4><ul><li><strong>Cold-Temperature Extraction (&lt; 40°C):</strong> Squeezed gently in wooden expellers without chemical solvents or thermal degradation.</li><li><strong>Natural Allyl Isothiocyanate:</strong> Retains the authentic pungent aroma that shields against microbial spoilage.</li><li><strong>Optimal 1:1 Omega-3 to Omega-6 Ratio:</strong> Supports cardiovascular wellness and natural joint lubrication.</li></ul>`,
        },
      ],
    });
  }
  console.log('✅ Blogs ready.');

  console.log('🎉 MongoDB database seeding completed successfully!');
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
