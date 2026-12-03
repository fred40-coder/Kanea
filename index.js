require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[Kanea] JWT_SECRET not set — using ephemeral in-memory secret');
}

const db = require('./db');
const { router: authRouter, requireAuth, publicUser, optionalUserId, phoneRe, normPhone } = require('./auth');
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
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 80, standardHeaders: true, legacyHeaders: false }), authRouter);

const same = (a, b) => {
  a = Buffer.from(String(a)); b = Buffer.from(String(b));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

function validateBands(list, unitLabel) {
  if (!Array.isArray(list) || !list.length || list.length > 6) {
    return `Provide 1 to 6 ${unitLabel} tariff bands`;
  }
  for (const b of list) {
    const from = Number(b.band_from);
    const rate = Number(b.rate_ghs);
    const to = b.band_to === '' || b.band_to == null ? null : Number(b.band_to);
    if (!Number.isFinite(from) || from < 0 || !Number.isFinite(rate) || rate <= 0 || rate > 500) {
      return `Each ${unitLabel} band needs a valid start value and positive rate`;
    }
    if (to !== null && (!Number.isFinite(to) || to <= from)) {
      return `Upper limit must be greater than start ${unitLabel}`;
    }
  }
  return null;
}

function sanitizeBands(list) {
  return list
    .map((b) => ({
      band_from: Number(b.band_from),
      band_to: b.band_to == null || b.band_to === '' ? null : Number(b.band_to),
      rate_ghs: +Number(b.rate_ghs).toFixed(4),
      note: b.note ? String(b.note).trim().slice(0, 60) : null,
    }))
    .sort((a, b) => a.band_from - b.band_from);
}

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/tariffs', (req, res) => {
  const uid = optionalUserId(req);
  const electricity = bands('electricity', uid);
  const water = bands('water', uid);
  const isCustom = electricity.some((b) => b.is_custom) || water.some((b) => b.is_custom);
  res.json({
    electricity,
    water,
    is_custom: isCustom,
    note: isCustom
      ? 'Custom household rates active. Reset anytime to PURC benchmark rates.'
      : 'PURC residential benchmark rates (GH₵). Taxes and levies may vary on receipts.',
  });
});

app.put('/api/my-tariffs', requireAuth, (req, res) => {
  const { electricity_rate, electricity_bands, water_bands } = req.body || {};

  if (Array.isArray(electricity_bands)) {
    const err = validateBands(electricity_bands, 'kWh');
    if (err) return res.status(400).json({ error: err });
    db.tariffs.replaceType('electricity', sanitizeBands(electricity_bands), req.userId);
  } else if (electricity_rate !== undefined) {
    const r = Number(electricity_rate);
    if (!Number.isFinite(r) || r <= 0 || r > 500) {
      return res.status(400).json({ error: 'Enter a valid electricity rate (GH₵/kWh)' });
    }
    db.tariffs.replaceType('electricity', [
      { band_from: 0, band_to: null, rate_ghs: +r.toFixed(4), note: 'Custom household rate per kWh' },
    ], req.userId);
  }

  if (Array.isArray(water_bands)) {
    const err = validateBands(water_bands, 'm³');
    if (err) return res.status(400).json({ error: err });
    db.tariffs.replaceType('water', sanitizeBands(water_bands), req.userId);
  }

  const electricity = bands('electricity', req.userId);
  const water = bands('water', req.userId);
  res.json({
    electricity,
    water,
    is_custom: electricity.some((b) => b.is_custom) || water.some((b) => b.is_custom),
    note: 'Custom household rates active. Reset anytime to PURC benchmark rates.',
  });
});

app.delete('/api/my-tariffs', requireAuth, (req, res) => {
  db.tariffs.resetUserTariffs(req.userId);
  res.json({
    electricity: bands('electricity', req.userId),
    water: bands('water', req.userId),
    is_custom: false,
    note: 'PURC residential benchmark rates (GH₵). Taxes and levies may vary on receipts.',
  });
});

// Admin only: replace global default bands, for example after a quarterly PURC review.
app.put('/api/tariffs', (req, res) => {
  if (!process.env.ADMIN_KEY || !same(req.get('x-admin-key') || '', process.env.ADMIN_KEY)) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  const { type, bands: list } = req.body || {};
  if (!['electricity', 'water'].includes(type)) {
    return res.status(400).json({ error: 'Send a valid type (electricity or water)' });
  }
  const err = validateBands(list, type === 'electricity' ? 'kWh' : 'm³');
  if (err) return res.status(400).json({ error: err });
  db.tariffs.replaceType(type, sanitizeBands(list), null);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => res.json(publicUser(req.user)));

app.patch('/api/me', requireAuth, (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.name !== undefined) {
    const name = String(b.name || '').trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'Enter your name' });
    patch.name = name;
  }
  if (b.phone !== undefined && !req.user.is_guest) {
    const ph = normPhone(b.phone);
    if (!phoneRe.test(ph)) return res.status(400).json({ error: 'Enter a valid phone number' });
    const existing = db.users.findByPhone(ph);
    if (existing && existing.id !== req.userId) {
      return res.status(409).json({ error: 'That phone number is already registered' });
    }
    patch.phone = ph;
  }
  const updated = db.users.update(req.userId, patch);
  res.json(publicUser(updated));
});

app.patch('/api/me/password', requireAuth, (req, res) => {
  if (req.user.is_guest || !req.user.password_hash) {
    return res.status(400).json({ error: 'Create an account first to set a password' });
  }
  const { current_password, new_password } = req.body || {};
  if (!bcrypt.compareSync(String(current_password || ''), req.user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  if (!new_password || String(new_password).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  db.users.update(req.userId, { password_hash: bcrypt.hashSync(String(new_password), 10) });
  res.json({ ok: true });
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
      (p.meter_no && p.meter_no.toLowerCase().includes(term)) ||
      (p.note && p.note.toLowerCase().includes(term))
    );
  }
  res.json(list.slice(0, 200));
});

app.patch('/api/purchases/:id', requireAuth, (req, res) => {
  const existing = db.purchases.findOwned(req.params.id, req.userId);
  if (!existing) return res.status(404).json({ error: 'Purchase not found' });

  const b = req.body || {};
  const patch = {};

  if (b.amount_ghs !== undefined) {
    const amt = Number(b.amount_ghs);
    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ error: 'Enter a valid amount in GH₵' });
    }
    patch.amount_ghs = +amt.toFixed(2);
  }
  if (b.units !== undefined) {
    const units = Number(b.units);
    if (!Number.isFinite(units) || units < 0 || units > 10000) {
      return res.status(400).json({ error: 'Enter valid units' });
    }
    patch.units = +units.toFixed(2);
  }
  if (b.note !== undefined) {
    patch.note = b.note ? String(b.note).trim().slice(0, 100) : null;
  }
  if (b.created_at !== undefined) {
    const d = new Date(b.created_at);
    if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid purchase date' });
    patch.created_at = d.toISOString();
  }

  const meter = db.meters.findOwned(existing.meter_id, req.userId);
  if (meter && meter.type === 'electricity' && patch.units !== undefined && patch.units !== existing.units) {
    const delta = patch.units - existing.units;
    const elapsedDays = (Date.now() - Date.parse(meter.balance_at)) / 864e5;
    const liveBalance = Math.max(0, meter.balance - meter.daily_use * elapsedDays);
    db.meters.update(meter.id, {
      balance: Math.max(0, +(liveBalance + delta).toFixed(2)),
      balance_at: new Date().toISOString(),
    });
  }

  const updated = db.purchases.update(existing.id, patch);
  res.json(updated);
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
  if (!['sms', 'app'].includes(b.channel)) {
    return res.status(400).json({ error: 'Choose SMS or In-app alerts' });
  }
  if (b.channel === 'sms' && (!req.user.phone || req.user.is_guest)) {
    return res.status(400).json({ error: 'Create an account with your phone number to enable SMS alerts, or use In-app alerts.' });
  }
  const updated = db.alerts.updateByUser(req.userId, {
    low_days: clamp(b.low_days, 3),
    due_days: clamp(b.due_days, 4),
    channel: b.channel,
    enabled: b.enabled ? 1 : 0,
  });
  res.json(updated);
});

app.get('/api/alerts/feed', requireAuth, (req, res) => {
  res.json(alerts.evaluateUserAlerts(req.userId));
});

app.get('/api/alerts/history', requireAuth, (req, res) => {
  res.json(db.notifications.listByUser(req.userId, 25));
});

app.post('/api/alerts/history/read', requireAuth, (req, res) => {
  db.notifications.markAllRead(req.userId);
  res.json({ ok: true });
});

app.post('/api/alerts/check', requireAuth, async (req, res, next) => {
  try {
    const result = await alerts.checkAndDispatchUserAlerts(req.user);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/alerts/test', requireAuth, async (req, res, next) => {
  try {
    const result = await alerts.sendTestAlert(req.user);
    res.json(result);
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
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
