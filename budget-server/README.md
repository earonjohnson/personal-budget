# Earon's Budget — Push Notification Server

## Setup (one time)

### 1. Generate VAPID keys
```bash
npm install
node generate-keys.js
```
Copy the output — you'll need it for Railway.

### 2. Deploy to Railway
1. Go to railway.app and create a free account
2. Click "New Project" → "Deploy from GitHub repo"
   OR use the Railway CLI: `railway up`
3. In Railway dashboard → your project → Variables, add:
   - `VAPID_PUBLIC_KEY` = (from generate-keys output)
   - `VAPID_PRIVATE_KEY` = (from generate-keys output)  
   - `VAPID_EMAIL` = mailto:your@email.com
4. Railway auto-deploys. Copy your Railway URL (e.g. https://earon-budget-server.up.railway.app)

### 3. Update the app
In index.html, set SERVER_URL to your Railway URL.
That's it — the app will auto-subscribe on next open.

## Endpoints
- GET  /                  — health check
- GET  /vapid-public-key  — sends public key to PWA
- POST /subscribe         — registers push subscription
- POST /alert-settings    — syncs alert config from app
- POST /budget-state      — syncs bills/vaults for server-side checks
- POST /notify/test       — fires a test push immediately
