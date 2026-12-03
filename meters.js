const express = require('express');
const db = require('./db');
const { elecRate, waterBill } = require('./tariff');

const router = express.Router();
const DAY = 864e5;
const now = () => new Date().toISOString();
const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const nonNeg = (v) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? n : null; };
const round = (n, d = 2) => +Number(n).toFixed(d);
const own = (req) => db.prepare('SELECT * FROM meters WHERE id = ? AND user_id = ?').get(req.params.id, req.userId);

// Prepaid balance falls over time: stored balance minus daily use since it was saved.
const current = (m) => Math.max(0, m.balance - m.daily_use * ((Date.now() - Date.parse(m.balance_at)) / DAY));
const status = (days) => (days > 7 ? 'green' : days > 2 ? 'amber' : 'red');

function dueDate(day) {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth() + (n.getDate() > day ? 1 : 0), day, 23, 59);
}

function view(m) {
  const o = { id: m.id, type: m.type, name: m.name, meter_no: m.meter_no };
  if (m.type === 'electricity') {
    const bal = current(m);
    const days = bal / m.daily_use;
    Object.assign(o, {
      daily_use: m.daily_use,
      balance_kwh: round(bal, 1),
      days_left: round(days, 1),
      runs_out_on: new Date(Date.now() + days * DAY).toISOString(),
      status: status(days),
    });
  } else {
    const due = dueDate(m.due_day);
    const daysToDue = Math.floor((due - Date.now()) / DAY);
    Object.assign(o, {
      used_m3: m.used_this_month,
      monthly_use: m.monthly_use,
      due_day: m.due_day,
      bill_so_far: round(waterBill(m.used_this_month)),
      estimated_bill: round(waterBill(Math.max(m.used_this_month, m.monthly_use))),
      due_on: due.toISOString(),
      days_to_due: daysToDue,
      status: status(daysToDue),
    });
  }
  return o;
}

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT * FROM meters WHERE user_id = ? ORDER BY id').all(req.userId).map(view));
});

router.post('/', (req, res) => {
  const b = req.body || {};
  if (!['electricity', 'water'].includes(b.type)) return res.status(400).json({ error: 'Choose electricity or water' });
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Give the meter a name' });
  if (db.prepare('SELECT COUNT(*) AS c FROM meters WHERE user_id = ?').get(req.userId).c >= 10)
    return res.status(400).json({ error: 'You can add up to 10 meters' });
  const i = db.prepare(`INSERT INTO meters(user_id,type,name,meter_no,balance,balance_at,daily_use,monthly_use,due_day)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(
    req.userId, b.type, name, String(b.meter_no || '').slice(0, 30) || null,
    nonNeg(b.balance) ?? 0, now(), pos(b.daily_use) || 6, pos(b.monthly_use) || 8,
    Math.min(28, Math.max(1, parseInt(b.due_day, 10) || 11)));
  res.status(201).json(view(db.prepare('SELECT * FROM meters WHERE id = ?').get(i.lastInsertRowid)));
});

router.patch('/:id', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  const b = req.body || {};
  // Re-base the balance first so a changed daily use does not rewrite the past.
  const nb = nonNeg(b.balance);
  const bal = nb !== null ? nb : m.type === 'electricity' ? current(m) : m.balance;
  db.prepare(`UPDATE meters SET name=?, balance=?, balance_at=?, daily_use=?, monthly_use=?, due_day=?, used_this_month=? WHERE id=?`).run(
    String(b.name || '').trim().slice(0, 60) || m.name, bal, now(),
    pos(b.daily_use) || m.daily_use, pos(b.monthly_use) || m.monthly_use,
    b.due_day != null ? Math.min(28, Math.max(1, parseInt(b.due_day, 10) || m.due_day)) : m.due_day,
    nonNeg(b.used_this_month) ?? m.used_this_month, m.id);
  res.json(view(db.prepare('SELECT * FROM meters WHERE id = ?').get(m.id)));
});

router.delete('/:id', (req, res) => {
  const r = db.prepare('DELETE FROM meters WHERE id = ? AND user_id = ?').run(req.params.id, req.userId);
  r.changes ? res.status(204).end() : res.status(404).json({ error: 'Meter not found' });
});

router.get('/:id/purchases', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  res.json(db.prepare('SELECT id,amount_ghs,units,created_at FROM purchases WHERE meter_id = ? ORDER BY id DESC LIMIT 100').all(m.id));
});

// Body: { amount_ghs } or { units }. Adds kWh to an electricity meter.
router.post('/:id/purchases', (req, res) => {
  const m = own(req);
  if (!m || m.type !== 'electricity') return res.status(404).json({ error: 'Electricity meter not found' });
  const rate = elecRate();
  let amount = pos(req.body && req.body.amount_ghs);
  let units = pos(req.body && req.body.units);
  if (!amount && !units) return res.status(400).json({ error: 'Enter an amount in GH₵ or units in kWh' });
  if (!units) units = amount / rate; else amount = units * rate;
  if (units > 5000) return res.status(400).json({ error: 'That amount is too large' });
  db.transaction(() => {
    db.prepare('UPDATE meters SET balance=?, balance_at=? WHERE id=?').run(current(m) + units, now(), m.id);
    db.prepare('INSERT INTO purchases(meter_id,amount_ghs,units,created_at) VALUES(?,?,?,?)').run(m.id, round(amount), round(units), now());
  })();
  res.status(201).json({ units: round(units), amount_ghs: round(amount), meter: view(own(req)) });
});

// Records the water bill as paid and starts a new month.
router.post('/:id/pay-bill', (req, res) => {
  const m = own(req);
  if (!m || m.type !== 'water') return res.status(404).json({ error: 'Water meter not found' });
  const amount = waterBill(Math.max(m.used_this_month, m.monthly_use));
  db.transaction(() => {
    db.prepare('INSERT INTO purchases(meter_id,amount_ghs,units,created_at) VALUES(?,?,?,?)').run(m.id, round(amount), m.used_this_month, now());
    db.prepare('UPDATE meters SET used_this_month = 0 WHERE id = ?').run(m.id);
  })();
  res.json(view(own(req)));
});

module.exports = { router, view };
