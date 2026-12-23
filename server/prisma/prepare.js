import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbUrl = (process.env.DATABASE_URL || '').trim();
const isSqlite = dbUrl.startsWith('file:');
const isPostgres = dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');

const targetSchema = path.join(__dirname, 'schema.prisma');
const mongoSchema = path.join(__dirname, 'schema.mongodb.prisma');
const pgSchema = path.join(__dirname, 'schema.postgresql.prisma');
const sqliteSchema = path.join(__dirname, 'schema.sqlite.prisma');

if (isPostgres && fs.existsSync(pgSchema)) {
  console.log('🔄 Detected PostgreSQL connection string. Switching to PostgreSQL Prisma schema...');
  fs.copyFileSync(pgSchema, targetSchema);
  console.log('✅ Updated schema.prisma for PostgreSQL');
} else if (isSqlite && fs.existsSync(sqliteSchema)) {
  console.log('📦 Detected SQLite connection string. Using local SQLite Prisma schema...');
  fs.copyFileSync(sqliteSchema, targetSchema);
  console.log('✅ Updated schema.prisma for SQLite');
} else if (fs.existsSync(mongoSchema)) {
  console.log('🍃 Using MongoDB Atlas Prisma schema...');
  fs.copyFileSync(mongoSchema, targetSchema);
  console.log('✅ Updated schema.prisma for MongoDB');
}
