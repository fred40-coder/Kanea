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

function optionalUserId(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET).id;
  } catch {
    return null;
  }
}

router.post('/guest', (req, res) => {
  const guest = db.seedGuestWorkspace();
  res.status(201).json({ token: sign(guest.id), user: publicUser(guest) });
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

  res.status(201).json({ token: sign(user.id), user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { phone, password } = req.body || {};
  const u = db.users.findByPhone(normPhone(phone));
  if (!u || !u.password_hash || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
    return res.status(401).json({ error: 'Wrong phone number or password' });
  }
  res.json({ token: sign(u.id), user: publicUser(u) });
});

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please sign in' });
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

module.exports = { router, requireAuth, publicUser };
