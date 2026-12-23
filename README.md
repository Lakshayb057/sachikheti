# 🌾 SachiKheti (ਸੱਚੀ ਖੇਤੀ) - Digital Agricultural Platform
> **Empowered by Lamma Farmer Producer Co. Ltd. (LFPC)**  
> Developed according to CodeVerse specifications ([CodeVerse.pdf](file:///e:/SachiKheti/CodeVerse.pdf))

---

## 🎨 Visual Identity & Brand Colors

The design system incorporates the brand identity extracted directly from the official logo lockup and badge:

* **Pure Crop Green (ਸੱਚੀ):** `#0A3E22` (Deep Forest) ➔ `#15733E` (Verdant Field) ➔ `#2E9D4E` (Sprout Green)
* **Harvest Sun Gold / Pure Ghee (ਖੇਤੀ):** `#B46F00` (Roasted Amber) ➔ `#E59800` (Pure Ghee) ➔ `#FBBF24` (Harvest Sun)
* **Brand Slogan:** `ਚੰਗੀ ਸੋਚ ਸਖ਼ਤ ਮਿਹਨਤ, ਫਿਰ ਹੁੰਦੀ ਰੱਬ ਦੀ ਰਹਿਮਤ`
* **Brand Assets in repository:**
  * Full Brand Lockup: `client/public/assets/brand/sachi-kheti-logo-full.jpg`
  * Emblem Badge: `client/public/assets/brand/sachi-kheti-emblem.jpg`

---

## 🔐 Superadmin Credentials

* **Admin Portal Trigger:** Click the **Admin** button in the top navbar.
* **Username:** `SachiKhetiAdmin`
* **Password:** `Sachi@Kheti123`
* **Access Capabilities:**
  * Live Order Management (Change status: `PENDING` ➔ `CONFIRMED` ➔ `PROCESSING` ➔ `SHIPPED` ➔ `DELIVERED`).
  * Catalog Management (Create, edit, change pricing, and toggle stock availability).
  * Real-time Revenue & Order Metrics.

---

## 🛒 Dual-Channel Ordering System

1. **1-Click WhatsApp Assisted Checkout:**
   * Customer fills address and clicks **Send Order to WhatsApp**.
   * Automatically formats ordered items, quantities, SKU names, address, and total into a message sent directly to LFPC (+91-8360253372).
2. **Prepaid Online Payment via Razorpay:**
   * Integrates cards, UPI, and NetBanking.
   * Cryptographic server-side payment signature verification.

---

## 🚀 Running Locally

### 1. Start the Express Backend
```bash
cd server
npm run dev
```
The server will run at `http://localhost:5000` (health check: `http://localhost:5000/api/health`).

### 2. Start the React Frontend
In a new terminal window:
```bash
cd client
npm run dev
```
The client will run at `http://localhost:3000` and automatically proxies `/api` calls to the server.

---

## ☁️ Deployment Architecture: MongoDB Atlas + Render / Cloud Server

This repository is configured to connect to **MongoDB Atlas** via Prisma ORM:

```
[Customer Browser] ──> HTTPS ──> [Express + React Production Server (Render / EC2)]
                                        ├── Static Files (/client/dist)
                                        └── /api/* ──> Prisma Client (MongoDB)
                                                             │
                                                             ▼
                                                   [MongoDB Atlas Cluster]
```

### 1. Configure MongoDB Atlas
1. In `server/.env` (and in your Render Dashboard Environment Variables), set:
   ```env
   DATABASE_URL="mongodb+srv://<db_user>:<db_password>@<cluster_host>/sachikheti?retryWrites=true&w=majority"
   ```
2. Ensure MongoDB Atlas **Network Access** allows connections from your server (`0.0.0.0/0` for Render dynamic IPs).
3. Sync indexes and seed initial data:
   ```bash
   cd server && node prisma/prepare.js && npx prisma generate && npx prisma db push && node prisma/seed.js
   ```

### 2. Render / Single-Server Deployment
1. Connect your repository to Render (uses `render.yaml` with `npm run build` and `npm start`).
2. Or on an Ubuntu server, install Node.js, Nginx, and PM2, copy `nginx.conf`, and run `./deploy.sh`.
