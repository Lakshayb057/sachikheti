import 'dotenv/config';
import { execSync } from 'child_process';
import './prepare.js';
import { resolveMongoUrl } from './mongo-url.js';

console.log('🚀 Starting MongoDB database initialization & synchronization...');
try {
  execSync('npx prisma generate', { stdio: 'inherit' });
  if (process.env.DATABASE_URL) {
    const resolvedUrl = await resolveMongoUrl(process.env.DATABASE_URL);
    console.log('📦 Pushing Prisma schema & indexes to target MongoDB database...');
    execSync('npx prisma db push --accept-data-loss', {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: resolvedUrl },
    });
    console.log('🌱 Checking / running initial seeds...');
    execSync('node prisma/seed.js', {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: resolvedUrl },
    });
  }
  console.log('✅ Database ready.');
} catch (error) {
  console.error('⚠️ Database setup note:', error.message);
}
