const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');

const router = express.Router();
const phoneRe = /^\+?[0-9]{9,15}$/;
const normPhone = (p) => String(p || '').replace(/[\s-]/g, '');
const sign = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });
const publicUser = (u) => ({ id: u.id, name: u.name, phone: u.phone });

router.post('/register', (req, res) => {
  const { name, phone, password } = req.body || {};
  const ph = normPhone(phone);
  if (!name || !String(name).trim() || String(name).length > 80) return res.status(400).json({ error: 'Enter your name' });
  if (!phoneRe.test(ph)) return res.status(400).json({ error: 'Enter a valid phone number' });
  if (!password || String(password).length < 8) return res.status(400).json({ error: 'Use a password with at least 8 characters' });
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(ph)) return res.status(409).json({ error: 'That phone number is already registered' });
  const hash = bcrypt.hashSync(String(password), 10);
  const r = db.prepare('INSERT INTO users(name,phone,password_hash,created_at) VALUES(?,?,?,?)')
    .run(String(name).trim(), ph, hash, new Date().toISOString());
  db.prepare('INSERT INTO alert_settings(user_id) VALUES(?)').run(r.lastInsertRowid);
  const user = db.prepare('SELECT id,name,phone FROM users WHERE id = ?').get(r.lastInsertRowid);
  res.status(201).json({ token: sign(user.id), user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { phone, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE phone = ?').get(normPhone(phone));
  if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash))
    return res.status(401).json({ error: 'Wrong phone number or password' });
  res.json({ token: sign(u.id), user: publicUser(u) });
});

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please sign in' });
  try {
    req.userId = jwt.verify(token, process.env.JWT_SECRET).id;
    next();
  } catch {
    res.status(401).json({ error: 'Your session ended. Please sign in again' });
  }
}

module.exports = { router, requireAuth };
