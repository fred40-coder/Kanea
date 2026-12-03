const express = require('express');
const db = require('./db');
const { elecRate, waterBill, waterBreakdown } = require('./tariff');

const router = express.Router();
const DAY = 864e5;
const now = () => new Date().toISOString();
const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const nonNeg = (v) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? n : null; };
const round = (n, d = 2) => +Number(n).toFixed(d);
const own = (req) => db.meters.findOwned(req.params.id, req.userId);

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
    const days = bal / Math.max(0.1, m.daily_use);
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
    const projectedM3 = Math.max(m.used_this_month, m.monthly_use);
    Object.assign(o, {
      used_m3: round(m.used_this_month, 2),
      monthly_use: m.monthly_use,
      due_day: m.due_day,
      bill_so_far: round(waterBill(m.used_this_month)),
      estimated_bill: round(waterBill(projectedM3)),
      breakdown: waterBreakdown(m.used_this_month),
      projected_breakdown: waterBreakdown(projectedM3),
      due_on: due.toISOString(),
      days_to_due: daysToDue,
      status: status(daysToDue),
    });
  }
  return o;
}

router.get('/', (req, res) => {
  res.json(db.meters.listByUser(req.userId).map(view));
});

router.post('/', (req, res) => {
  const b = req.body || {};
  if (!['electricity', 'water'].includes(b.type)) {
    return res.status(400).json({ error: 'Choose electricity or water' });
  }
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Give the meter a name' });
  if (db.meters.countByUser(req.userId) >= 10) {
    return res.status(400).json({ error: 'You can add up to 10 meters' });
  }

  const created = db.meters.create({
    user_id: req.userId,
    type: b.type,
    name,
    meter_no: String(b.meter_no || '').trim().slice(0, 30) || null,
    balance: nonNeg(b.balance) ?? 0,
    balance_at: now(),
    daily_use: pos(b.daily_use) || 6,
    monthly_use: pos(b.monthly_use) || 8,
    used_this_month: nonNeg(b.used_this_month) ?? 0,
    due_day: Math.min(28, Math.max(1, parseInt(b.due_day, 10) || 11)),
  });
  res.status(201).json(view(created));
});

router.patch('/:id', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  const b = req.body || {};
  const nb = nonNeg(b.balance);
  const bal = nb !== null ? nb : m.type === 'electricity' ? current(m) : m.balance;

  const updated = db.meters.update(m.id, {
    name: String(b.name || '').trim().slice(0, 60) || m.name,
    meter_no: b.meter_no !== undefined ? (String(b.meter_no || '').trim().slice(0, 30) || null) : m.meter_no,
    balance: bal,
    balance_at: now(),
    daily_use: pos(b.daily_use) || m.daily_use,
    monthly_use: pos(b.monthly_use) || m.monthly_use,
    due_day: b.due_day != null ? Math.min(28, Math.max(1, parseInt(b.due_day, 10) || m.due_day)) : m.due_day,
    used_this_month: nonNeg(b.used_this_month) ?? m.used_this_month,
  });
  res.json(view(updated));
});

router.delete('/:id', (req, res) => {
  const deleted = db.meters.deleteOwned(req.params.id, req.userId);
  deleted ? res.status(204).end() : res.status(404).json({ error: 'Meter not found' });
});

router.get('/:id/purchases', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  res.json(db.purchases.listByMeter(m.id, 100));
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

  const updated = db.meters.update(m.id, { balance: current(m) + units, balance_at: now() });
  const purchase = db.purchases.create({
    meter_id: m.id,
    amount_ghs: round(amount),
    units: round(units),
    created_at: now(),
  });
  res.status(201).json({ units: round(units), amount_ghs: round(amount), purchase, meter: view(updated) });
});

// Records the water bill as paid and starts a new month.
router.post('/:id/pay-bill', (req, res) => {
  const m = own(req);
  if (!m || m.type !== 'water') return res.status(404).json({ error: 'Water meter not found' });
  const customAmount = pos(req.body && req.body.amount_ghs);
  const amount = customAmount || waterBill(Math.max(m.used_this_month, m.monthly_use));
  const purchase = db.purchases.create({
    meter_id: m.id,
    amount_ghs: round(amount),
    units: round(m.used_this_month, 2),
    created_at: now(),
  });
  const updated = db.meters.update(m.id, { used_this_month: 0 });
  res.json({ purchase, meter: view(updated) });
});

module.exports = { router, view };
