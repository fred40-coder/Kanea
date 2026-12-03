require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[Kanea] JWT_SECRET not set — using ephemeral in-memory secret');
}

const db = require('./db');
const { router: authRouter, requireAuth, publicUser } = require('./auth');
const meters = require('./meters');
const { bands } = require('./tariff');
const alerts = require('./alerts');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({
  frameguard: false,
  contentSecurityPolicy: {
    directives: {
      'frame-ancestors': null,
      'upgrade-insecure-requests': null,
    },
  },
}));
app.use(express.json({ limit: '24kb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }), authRouter);

const same = (a, b) => {
  a = Buffer.from(String(a)); b = Buffer.from(String(b));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/tariffs', (req, res) =>
  res.json({
    electricity: bands('electricity'),
    water: bands('water'),
    note: 'PURC residential benchmark rates (GH₵). Taxes and service charges may vary on receipts.',
  })
);

// Admin only: replace the bands for one utility, for example after a quarterly PURC review.
app.put('/api/tariffs', (req, res) => {
  if (!process.env.ADMIN_KEY || !same(req.get('x-admin-key') || '', process.env.ADMIN_KEY)) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  const { type, bands: list } = req.body || {};
  if (!['electricity', 'water'].includes(type) || !Array.isArray(list) || !list.length) {
    return res.status(400).json({ error: 'Send a type and a list of bands' });
  }
  for (const b of list) {
    if (!(Number(b.rate_ghs) > 0) || !(Number(b.band_from) >= 0)) {
      return res.status(400).json({ error: 'Invalid band' });
    }
  }
  db.tariffs.replaceType(type, list);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => res.json(publicUser(req.user)));

app.patch('/api/me', requireAuth, (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Enter your name' });
  const updated = db.users.update(req.userId, { name });
  res.json(publicUser(updated));
});

app.use('/api/meters', requireAuth, meters.router);

app.get('/api/purchases', requireAuth, (req, res) => {
  let list = db.purchases.listByUser(req.userId);
  const { type, meter_id, q } = req.query;
  if (type === 'electricity' || type === 'water') {
    list = list.filter((p) => p.meter_type === type);
  }
  if (meter_id) {
    const mid = Number(meter_id);
    list = list.filter((p) => p.meter_id === mid);
  }
  if (q && String(q).trim()) {
    const term = String(q).trim().toLowerCase();
    list = list.filter((p) =>
      p.meter_name.toLowerCase().includes(term) ||
      (p.meter_no && p.meter_no.toLowerCase().includes(term))
    );
  }
  res.json(list.slice(0, 200));
});

app.delete('/api/purchases/:id', requireAuth, (req, res) => {
  const deleted = db.purchases.deleteOwned(req.params.id, req.userId);
  deleted ? res.status(204).end() : res.status(404).json({ error: 'Purchase not found' });
});

app.get('/api/usage/summary', requireAuth, (req, res) => {
  const all = db.purchases.listByUser(req.userId);
  const userMeters = db.meters.listByUser(req.userId).map(meters.view);

  const nowDate = new Date();
  const currentMonthKey = nowDate.toISOString().slice(0, 7);
  const prevDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
  const prevMonthKey = prevDate.toISOString().slice(0, 7);

  let thisMonthTotal = 0;
  let thisMonthElec = 0;
  let thisMonthWater = 0;
  let prevMonthTotal = 0;

  const monthlyBuckets = new Map();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-US', { month: 'short' });
    monthlyBuckets.set(key, { month: key, label, electricity: 0, water: 0, total: 0 });
  }

  for (const p of all) {
    const mKey = p.created_at.slice(0, 7);
    if (mKey === currentMonthKey) {
      thisMonthTotal += p.amount_ghs;
      if (p.meter_type === 'electricity') thisMonthElec += p.amount_ghs;
      else thisMonthWater += p.amount_ghs;
    } else if (mKey === prevMonthKey) {
      prevMonthTotal += p.amount_ghs;
    }
    const bucket = monthlyBuckets.get(mKey);
    if (bucket) {
      if (p.meter_type === 'electricity') bucket.electricity += p.amount_ghs;
      else bucket.water += p.amount_ghs;
      bucket.total += p.amount_ghs;
    }
  }

  const elecMeters = userMeters.filter((m) => m.type === 'electricity');
  const totalDailyKwh = elecMeters.reduce((s, m) => s + m.daily_use, 0);
  const totalBalanceKwh = elecMeters.reduce((s, m) => s + m.balance_kwh, 0);
  const waterMeters = userMeters.filter((m) => m.type === 'water');
  const projectedWaterBill = waterMeters.reduce((s, m) => s + m.estimated_bill, 0);

  res.json({
    this_month_ghs: +thisMonthTotal.toFixed(2),
    prev_month_ghs: +prevMonthTotal.toFixed(2),
    this_month_electricity_ghs: +thisMonthElec.toFixed(2),
    this_month_water_ghs: +thisMonthWater.toFixed(2),
    total_daily_kwh: +totalDailyKwh.toFixed(1),
    total_balance_kwh: +totalBalanceKwh.toFixed(1),
    projected_water_bill_ghs: +projectedWaterBill.toFixed(2),
    series: Array.from(monthlyBuckets.values()).map((b) => ({
      month: b.month,
      label: b.label,
      electricity: +b.electricity.toFixed(2),
      water: +b.water.toFixed(2),
      total: +b.total.toFixed(2),
    })),
  });
});

app.get('/api/alerts', requireAuth, (req, res) => res.json(db.alerts.getByUser(req.userId)));

app.put('/api/alerts', requireAuth, (req, res) => {
  const b = req.body || {};
  const clamp = (v, d) => Math.min(14, Math.max(1, parseInt(v, 10) || d));
  const channel = ['sms', 'whatsapp', 'app'].includes(b.channel) ? b.channel : 'sms';
  const updated = db.alerts.updateByUser(req.userId, {
    low_days: clamp(b.low_days, 3),
    due_days: clamp(b.due_days, 4),
    channel,
    enabled: b.enabled ? 1 : 0,
  });
  res.json(updated);
});

app.get('/api/alerts/feed', requireAuth, (req, res) => {
  res.json(alerts.evaluateUserAlerts(req.userId));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/app.js', (req, res) => res.sendFile(path.join(__dirname, 'app.js')));
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json');
  res.sendFile(path.join(__dirname, 'pwa', 'manifest.webmanifest'));
});
app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'sw.js'));
});
app.get('/icon.svg', (req, res) => res.sendFile(path.join(__dirname, 'pwa', 'icon.svg')));
app.get('/pwa-192x192.png', (req, res) => res.sendFile(path.join(__dirname, 'pwa', 'pwa-192x192.png')));
app.get('/pwa-512x512.png', (req, res) => res.sendFile(path.join(__dirname, 'pwa', 'pwa-512x512.png')));
app.get('/pwa-maskable-512x512.png', (req, res) => res.sendFile(path.join(__dirname, 'pwa', 'pwa-maskable-512x512.png')));
app.get('/apple-touch-icon.png', (req, res) => res.sendFile(path.join(__dirname, 'pwa', 'apple-touch-icon.png')));
app.get('/assets/kanea-logo.jpg', (req, res) => res.sendFile(path.join(__dirname, 'src', 'assets', 'images', 'kanea_adinkra_logo_1796289108499.jpg')));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`Kanea is running on http://0.0.0.0:${port}`);
  alerts.start();
});
