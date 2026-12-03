require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('Set JWT_SECRET (at least 16 characters) in your .env file.');
  process.exit(1);
}

const db = require('./db');
const { router: authRouter, requireAuth } = require('./auth');
const meters = require('./meters');
const { bands } = require('./tariff');
const alerts = require('./alerts');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null } } }));
app.use(express.json({ limit: '20kb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }), authRouter);

const same = (a, b) => {
  a = Buffer.from(String(a)); b = Buffer.from(String(b));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

app.get('/api/tariffs', (req, res) =>
  res.json({ electricity: bands('electricity'), water: bands('water'), note: 'Example rates. Check the current PURC tariff.' }));

// Admin only: replace the bands for one utility, for example after a quarterly PURC review.
app.put('/api/tariffs', (req, res) => {
  if (!process.env.ADMIN_KEY || !same(req.get('x-admin-key') || '', process.env.ADMIN_KEY))
    return res.status(403).json({ error: 'Not allowed' });
  const { type, bands: list } = req.body || {};
  if (!['electricity', 'water'].includes(type) || !Array.isArray(list) || !list.length)
    return res.status(400).json({ error: 'Send a type and a list of bands' });
  for (const b of list)
    if (!(Number(b.rate_ghs) > 0) || !(Number(b.band_from) >= 0)) return res.status(400).json({ error: 'Invalid band' });
  db.transaction(() => {
    db.prepare('DELETE FROM tariffs WHERE type = ?').run(type);
    const ins = db.prepare('INSERT INTO tariffs(type,band_from,band_to,rate_ghs,note) VALUES(?,?,?,?,?)');
    for (const b of list) ins.run(type, +b.band_from, b.band_to == null ? null : +b.band_to, +b.rate_ghs, b.note || null);
  })();
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) =>
  res.json(db.prepare('SELECT id,name,phone FROM users WHERE id = ?').get(req.userId)));

app.use('/api/meters', requireAuth, meters.router);

app.get('/api/alerts', requireAuth, (req, res) =>
  res.json(db.prepare('SELECT low_days,due_days,channel,enabled FROM alert_settings WHERE user_id = ?').get(req.userId)));

app.put('/api/alerts', requireAuth, (req, res) => {
  const b = req.body || {};
  const clamp = (v, d) => Math.min(14, Math.max(1, parseInt(v, 10) || d));
  const channel = ['sms', 'whatsapp', 'app'].includes(b.channel) ? b.channel : 'sms';
  db.prepare('UPDATE alert_settings SET low_days=?, due_days=?, channel=?, enabled=? WHERE user_id=?')
    .run(clamp(b.low_days, 2), clamp(b.due_days, 3), channel, b.enabled ? 1 : 0, req.userId);
  res.json(db.prepare('SELECT low_days,due_days,channel,enabled FROM alert_settings WHERE user_id = ?').get(req.userId));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Kanea is running on http://localhost:${port}`);
  alerts.start();
});
