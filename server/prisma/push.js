import 'dotenv/config';
import { execSync } from 'child_process';
import { resolveMongoUrl } from './mongo-url.js';

const resolvedUrl = await resolveMongoUrl(process.env.DATABASE_URL);

if (!resolvedUrl) {
  console.log('⚠️ DATABASE_URL is not set; skipping prisma db push.');
  process.exit(0);
}

console.log('📦 Pushing Prisma schema & indexes to MongoDB...');
execSync('npx prisma db push --accept-data-loss', {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: resolvedUrl,
  },
});
