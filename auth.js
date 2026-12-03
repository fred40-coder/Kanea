const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');

const router = express.Router();
const phoneRe = /^\+?[0-9]{9,15}$/;
const normPhone = (p) => String(p || '').replace(/[\s-]/g, '');
const sign = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });
const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  phone: u.phone,
  is_guest: Boolean(u.is_guest),
});

function parseCookieToken(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === 'kanea_sid') {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function setSessionCookie(req, res, token) {
  const isHttps = req.secure || String(req.get('x-forwarded-proto') || '').includes('https');
  const attrs = [
    `kanea_sid=${encodeURIComponent(token)}`,
    'Path=/',
    'Max-Age=2592000',
    'HttpOnly',
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req, res) {
  const isHttps = req.secure || String(req.get('x-forwarded-proto') || '').includes('https');
  const attrs = ['kanea_sid=', 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function extractToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return { token: h.slice(7), viaCookie: false };
  const c = parseCookieToken(req);
  if (c) return { token: c, viaCookie: true };
  return { token: null, viaCookie: false };
}

function optionalUserId(req) {
  const { token } = extractToken(req);
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET).id;
  } catch {
    return null;
  }
}

router.get('/session', (req, res) => {
  const uid = optionalUserId(req);
  const u = uid ? db.users.findById(uid) : null;
  if (!u) return res.status(401).json({ error: 'No active session' });
  const token = sign(u.id);
  setSessionCookie(req, res, token);
  res.json({ token, user: publicUser(u) });
});

router.post('/guest', (req, res) => {
  const guest = db.createGuestUser();
  const token = sign(guest.id);
  setSessionCookie(req, res, token);
  res.status(201).json({ token, user: publicUser(guest) });
});

router.post('/register', (req, res) => {
  const { name, phone, password, keep_guest_data } = req.body || {};
  const ph = normPhone(phone);
  if (!name || !String(name).trim() || String(name).length > 80) {
    return res.status(400).json({ error: 'Enter your name' });
  }
  if (!phoneRe.test(ph)) {
    return res.status(400).json({ error: 'Enter a valid phone number' });
  }
  if (!password || String(password).length < 8) {
    return res.status(400).json({ error: 'Use a password with at least 8 characters' });
  }
  if (db.users.findByPhone(ph)) {
    return res.status(409).json({ error: 'That phone number is already registered' });
  }

  const hash = bcrypt.hashSync(String(password), 10);
  const user = db.users.create({
    name: String(name).trim(),
    phone: ph,
    password_hash: hash,
    is_guest: false,
  });

  if (keep_guest_data) {
    const guestId = optionalUserId(req);
    const guestUser = guestId ? db.users.findById(guestId) : null;
    if (guestUser && guestUser.is_guest) {
      db.transferWorkspace(guestUser.id, user.id);
    }
  }

  const token = sign(user.id);
  setSessionCookie(req, res, token);
  res.status(201).json({ token, user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { phone, password } = req.body || {};
  const u = db.users.findByPhone(normPhone(phone));
  if (!u || !u.password_hash || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
    return res.status(401).json({ error: 'Wrong phone number or password' });
  }
  const token = sign(u.id);
  setSessionCookie(req, res, token);
  res.json({ token, user: publicUser(u) });
});

router.post('/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

function requireAuth(req, res, next) {
  const { token, viaCookie } = extractToken(req);
  if (!token) return res.status(401).json({ error: 'Please sign in' });

  // CSRF check for cookie-only mutations
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.get('origin');
    const host = req.get('x-forwarded-host') || req.get('host');
    const hasCustomHeader = Boolean(req.get('x-requested-with'));
    let originOk = false;
    if (origin && host) {
      try {
        originOk = new URL(origin).host === host;
      } catch {}
    }
    if (!originOk && !hasCustomHeader) {
      return res.status(403).json({ error: 'Request origin check failed' });
    }
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const u = db.users.findById(payload.id);
    if (!u) return res.status(401).json({ error: 'Session expired. Please continue again.' });
    req.userId = u.id;
    req.user = u;
    next();
  } catch {
    res.status(401).json({ error: 'Your session ended. Please sign in again' });
  }
}

module.exports = { router, requireAuth, publicUser, optionalUserId, phoneRe, normPhone };
