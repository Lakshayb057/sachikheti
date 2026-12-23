#!/bin/bash
# ==============================================================================
# SachiKheti Automated Deployment Script for Single AWS EC2 / Linux Server
# ==============================================================================

set -e

echo "🚀 Starting SachiKheti deployment..."

PROJECT_DIR="/var/www/sachikheti"
cd $PROJECT_DIR

# 1. Update source code (if using git)
# git pull origin main

# 2. Install server dependencies & prepare Prisma for MongoDB Atlas
echo "📦 Installing server dependencies..."
cd $PROJECT_DIR/server
npm install --production=false

# 3. Sync MongoDB Atlas Prisma schema & indexes
echo "🗄️ Syncing Prisma schema with MongoDB Atlas..."
node prisma/prepare.js
npx prisma generate
node prisma/push.js
node prisma/seed.js

# 4. Install client dependencies & build frontend bundle
echo "🎨 Building frontend production bundle..."
cd $PROJECT_DIR/client
npm install
npm run build

# 5. Restart PM2 background process
echo "🔄 Reloading Node.js backend with PM2..."
cd $PROJECT_DIR
mkdir -p logs
pm2 reload ecosystem.config.cjs || pm2 start ecosystem.config.cjs
pm2 save

# 6. Test and reload Nginx
echo "🌐 Reloading Nginx..."
sudo nginx -t && sudo systemctl reload nginx

echo "✅ SachiKheti is successfully deployed and running!"
