import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { resolveMongoUrl } from '../prisma/mongo-url.js';

const globalForPrisma = globalThis;

if (!globalForPrisma.__sachikhetiPrisma) {
  const resolvedUrl = await resolveMongoUrl(process.env.DATABASE_URL);
  globalForPrisma.__sachikhetiPrisma = new PrismaClient(
    resolvedUrl ? { datasources: { db: { url: resolvedUrl } } } : undefined
  );
}

const prisma = globalForPrisma.__sachikhetiPrisma;

export const isValidObjectId = (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);

export default prisma;
