require('dotenv').config();
const express = require('express');
const webpush = require('web-push');
const cors = require('cors');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
app.use(cors({ origin: '*' }));

// ============================================================
// VAPID SETUP
// ============================================================
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const VAPID_EMAIL   = process.env.VAPID_EMAIL || 'mailto:earon@budget.app';

if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
  console.error('❌ Missing VAPID keys. Run: node generate-keys.js');
  process.exit(1);
}

webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC, VAPID_PRIVATE);

// ============================================================
// SIMPLE FILE-BASED STORE (no DB needed)
// ============================================================
const STORE_PATH = path.join(__dirname, 'store.json');

function readStore() {
  try {
    if (fs.existsSync(STORE_PATH)) return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  } catch(e) {}
  return { subscription: null, alertSettings: null, budgetState: null };
}

function writeStore(data) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2));
}

// ============================================================
// ROUTES
// ============================================================

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', message: "Earon's Budget Server 🟢" });
});

// Send VAPID public key to the app
app.get('/vapid-public-key', (req, res) => {
  res.json({ publicKey: VAPID_PUBLIC });
});

// App registers its push subscription
app.post('/subscribe', (req, res) => {
  const { subscription } = req.body;
  if (!subscription) return res.status(400).json({ error: 'No subscription provided' });
  const store = readStore();
  store.subscription = subscription;
  writeStore(store);
  console.log('✅ Push subscription saved');
  res.json({ success: true });
});

// App syncs alert settings to server
app.post('/alert-settings', (req, res) => {
  const { alertSettings } = req.body;
  if (!alertSettings) return res.status(400).json({ error: 'No alert settings provided' });
  const store = readStore();
  store.alertSettings = alertSettings;
  writeStore(store);
  console.log('✅ Alert settings updated');
  res.json({ success: true });
});

// App syncs budget state (bills, vaults, income) to server
app.post('/budget-state', (req, res) => {
  const { state } = req.body;
  if (!state) return res.status(400).json({ error: 'No state provided' });
  const store = readStore();
  store.budgetState = state;
  writeStore(store);
  console.log('✅ Budget state updated');
  res.json({ success: true });
});

// Manual trigger (for testing from browser)
app.post('/notify/test', async (req, res) => {
  const result = await sendNotification('🧪 Test Notification', "Earon's Budget server is live and pushing!");
  res.json(result);
});

// ============================================================
// PUSH HELPER
// ============================================================
async function sendNotification(title, body, data = {}) {
  const store = readStore();
  if (!store.subscription) {
    console.log('⚠️ No subscription registered yet');
    return { success: false, reason: 'no_subscription' };
  }
  const payload = JSON.stringify({ title, body, ...data });
  try {
    await webpush.sendNotification(store.subscription, payload);
    console.log(`📤 Pushed: ${title}`);
    return { success: true };
  } catch(e) {
    console.error('Push failed:', e.statusCode, e.message);
    // Subscription expired or invalid — clear it
    if (e.statusCode === 410 || e.statusCode === 404) {
      const store2 = readStore();
      store2.subscription = null;
      writeStore(store2);
      console.log('🗑️ Cleared expired subscription');
    }
    return { success: false, reason: e.message };
  }
}

// ============================================================
// NOTIFICATION LOGIC
// ============================================================
function getTodayDay() {
  return new Date().getDate();
}

function getHourMinute() {
  const now = new Date();
  return { hour: now.getHours(), minute: now.getMinutes() };
}

function fmtUSD(n) {
  if (n == null || isNaN(n)) return '—';
  return '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function shouldFireBillFreq(freq, daysUntilDue) {
  switch(freq) {
    case 'off':    return false;
    case 'day1':   return daysUntilDue === 1;
    case 'day3':   return daysUntilDue === 3;
    case 'day7':   return daysUntilDue === 7;
    case 'day1+3': return daysUntilDue === 1 || daysUntilDue === 3;
    case 'day3+7': return daysUntilDue === 3 || daysUntilDue === 7;
    default:       return false;
  }
}

async function runDailyCheckin() {
  const store = readStore();
  if (!store.budgetState || !store.alertSettings) return;

  const { bills = [], vaults = [], income = 0 } = store.budgetState;
  const alerts = store.alertSettings;
  const gl = alerts.globals || {};
  const today = getTodayDay();

  const lines = [];

  // Bill summary
  const unpaidBills = bills.filter(b => !b.paid);
  const totalUnpaid = unpaidBills.reduce((a, b) => a + (b.amt || 0), 0);
  const paidCount = bills.filter(b => b.paid).length;

  lines.push(`📊 ${paidCount}/${bills.length} bills paid · ${fmtUSD(totalUnpaid)} still owed`);

  // Due soon
  const dueSoon = unpaidBills.filter(b => b.dueDay && (b.dueDay - today) >= 0 && (b.dueDay - today) <= 3);
  if (dueSoon.length) {
    lines.push('⚡ Due soon: ' + dueSoon.map(b => b.name + ' ' + fmtUSD(b.amt)).join(', '));
  }

  // Vault summary
  if (vaults.length) {
    const totalSaved = vaults.reduce((a, v) => a + (v.current || 0), 0);
    lines.push(`🏦 ${vaults.length} vaults · ${fmtUSD(totalSaved)} saved`);
  }

  await sendNotification("Earon's Budget — Daily Check-In 💰", lines.join('\n'));
}

async function runBillReminders() {
  const store = readStore();
  if (!store.budgetState || !store.alertSettings) return;

  const { bills = [] } = store.budgetState;
  const alerts = store.alertSettings;
  const billAlerts = alerts.bills || {};
  const today = getTodayDay();

  // Build today's date string as a key e.g. "2026-06-06"
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()+1}-${now.getDate()}`;

  // Load fired log — tracks which bill+day combos already notified today
  const firedLog = store.firedLog || {};

  const toNotify = [];

  bills.forEach(bill => {
    if (bill.paid || !bill.dueDay) return;
    const cfg = billAlerts[bill.name];
    const on  = cfg ? cfg.on !== false : true;
    const freq = cfg ? (cfg.freq || 'day3') : 'day3';
    if (!on || freq === 'off') return;

    const daysUntil = bill.dueDay - today;
    if (daysUntil < 0) return;

    if (shouldFireBillFreq(freq, daysUntil)) {
      // Build a unique key for this bill on this day
      const fireKey = `${bill.name}::${todayKey}::${daysUntil}`;
      if (firedLog[fireKey]) {
        console.log(`⏭ Already fired today: ${bill.name}`);
        return; // skip — already sent today
      }
      toNotify.push({ bill, daysUntil, fireKey });
    }
  });

  for (const { bill, daysUntil, fireKey } of toNotify) {
    const title = daysUntil === 0
      ? `💳 ${bill.name} — Due TODAY`
      : daysUntil === 1
      ? `💳 ${bill.name} — Due Tomorrow`
      : `💳 ${bill.name} — Due in ${daysUntil} days`;
    const result = await sendNotification(title, fmtUSD(bill.amt));
    if (result.success) {
      // Mark as fired so it won't repeat today
      firedLog[fireKey] = todayKey;
    }
    await new Promise(r => setTimeout(r, 500));
  }

  // Purge old log entries (keep only today's) to prevent the file growing forever
  const cleanedLog = {};
  Object.entries(firedLog).forEach(([k, v]) => {
    if (v === todayKey) cleanedLog[k] = v;
  });

  // Persist the updated log
  const store2 = readStore();
  store2.firedLog = cleanedLog;
  writeStore(store2);
}

async function runVaultAlerts() {
  const store = readStore();
  if (!store.budgetState || !store.alertSettings) return;

  const { vaults = [] } = store.budgetState;
  const alerts = store.alertSettings;
  const vaultAlerts = alerts.vaults || {};
  const lastVaultState = store.lastVaultState || {};

  const toNotify = [];

  vaults.forEach(vault => {
    const cfg = vaultAlerts[vault.name];
    const on  = cfg ? cfg.on !== false : true;
    const freq = cfg ? (cfg.freq || 'monthly') : 'monthly';
    if (!on || freq === 'off') return;

    const pct = vault.goal > 0 ? Math.round((vault.current || 0) / vault.goal * 100) : 0;
    const prevPct = lastVaultState[vault.name] || 0;

    if (freq === 'pct25' && pct >= 25 && prevPct < 25) toNotify.push({ vault, pct, msg: '25% reached! 🎯' });
    if (freq === 'pct50' && pct >= 50 && prevPct < 50) toNotify.push({ vault, pct, msg: 'Halfway there! 🔥' });
    if (freq === 'pct75' && pct >= 75 && prevPct < 75) toNotify.push({ vault, pct, msg: '75% done! Almost there! 💪' });
    if (freq === 'goal'  && pct >= 100 && prevPct < 100) toNotify.push({ vault, pct, msg: 'Goal reached! 🎉' });

    if (freq === 'weekly') {
      const dayOfWeek = new Date().getDay();
      if (dayOfWeek === 1) { // Monday
        toNotify.push({ vault, pct, msg: `Weekly update: ${pct}% complete` });
      }
    }
    if (freq === 'monthly') {
      const dayOfMonth = new Date().getDate();
      if (dayOfMonth === 1) {
        toNotify.push({ vault, pct, msg: `Monthly update: ${pct}% complete` });
      }
    }

    // Save current state for next comparison
    lastVaultState[vault.name] = pct;
  });

  // Persist last vault state
  const store2 = readStore();
  store2.lastVaultState = lastVaultState;
  writeStore(store2);

  for (const { vault, pct, msg } of toNotify) {
    await sendNotification(
      `🏦 ${vault.name} — ${msg}`,
      `${fmtUSD(vault.current || 0)} saved of ${fmtUSD(vault.goal)} goal · ${pct}%`
    );
    await new Promise(r => setTimeout(r, 500));
  }
}

async function runLowBalanceCheck() {
  const store = readStore();
  if (!store.budgetState || !store.alertSettings) return;

  const gl = store.alertSettings.globals || {};
  if (!gl.lowbal) return;

  const { bills = [], income = 0 } = store.budgetState;
  const totalBills = bills.reduce((a, b) => a + (b.amt || 0), 0);
  const leftover = income - totalBills;
  const threshold = gl.lowbalAmt || 500;

  if (leftover < threshold) {
    await sendNotification(
      '⚠️ Low Balance Warning',
      `Leftover is ${fmtUSD(leftover)} — below your ${fmtUSD(threshold)} threshold`
    );
  }
}

function ordinal(n) {
  const s = ['th','st','nd','rd'];
  const v = n % 100;
  return s[(v-20)%10] || s[v] || s[0];
}

// ============================================================
// CRON JOBS
// ============================================================

// Every hour — check bill reminders & vault milestones
cron.schedule('0 * * * *', async () => {
  console.log('⏰ Hourly check running...');
  await runBillReminders();
  await runVaultAlerts();
  await runLowBalanceCheck();
});

// Every minute — check if it's time for the user's daily check-in
cron.schedule('* * * * *', async () => {
  const store = readStore();
  if (!store.alertSettings) return;
  const gl = store.alertSettings.globals || {};
  if (!gl.daily || !gl.dailyTime) return;

  const [targetHour, targetMin] = gl.dailyTime.split(':').map(Number);
  const { hour, minute } = getHourMinute();

  if (hour === targetHour && minute === targetMin) {
    console.log('🌅 Firing daily check-in...');
    await runDailyCheckin();
  }
});

console.log('✅ Cron jobs scheduled');

// ============================================================
// START
// ============================================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Earon's Budget Server running on port ${PORT}`);
  console.log(`📤 VAPID public key: ${VAPID_PUBLIC?.slice(0,20)}...`);
});
