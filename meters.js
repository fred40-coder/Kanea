const express = require('express');
const db = require('./db');
const { elecUnitsFromAmount, elecCostFromUnits, waterBill, waterBreakdown } = require('./tariff');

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

function safeIsoDate(input) {
  if (!input) return now();
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return now();
  return d.toISOString();
}

function view(m) {
  const o = { id: m.id, type: m.type, name: m.name, meter_no: m.meter_no };
  if (m.type === 'electricity') {
    const bal = current(m);
    const days = bal / Math.max(0.05, m.daily_use);
    Object.assign(o, {
      daily_use: m.daily_use,
      balance_kwh: round(bal, 1),
      days_left: round(days, 1),
      runs_out_on: new Date(Date.now() + days * DAY).toISOString(),
      status: status(days),
    });
  } else {
    const nowDate = new Date();
    const due = dueDate(m.due_day);
    const daysToDue = Math.floor((due - Date.now()) / DAY);
    const daysInMonth = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate();
    const dayOfMonth = Math.max(1, nowDate.getDate());
    const paceM3 = m.used_this_month > 0 ? round((m.used_this_month / dayOfMonth) * daysInMonth, 2) : m.monthly_use;
    const projectedM3 = Math.max(m.used_this_month, m.monthly_use, m.used_this_month > 0 ? paceM3 : 0);
    Object.assign(o, {
      used_m3: round(m.used_this_month, 2),
      monthly_use: m.monthly_use,
      pace_m3: paceM3,
      due_day: m.due_day,
      bill_so_far: round(waterBill(m.used_this_month, m.user_id)),
      estimated_bill: round(waterBill(projectedM3, m.user_id)),
      breakdown: waterBreakdown(m.used_this_month, m.user_id),
      projected_breakdown: waterBreakdown(projectedM3, m.user_id),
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

  let balance = 0;
  let dailyUse = 1;
  let monthlyUse = 1;
  let usedThisMonth = 0;
  let dueDay = 1;

  if (b.type === 'electricity') {
    const bal = nonNeg(b.balance);
    if (bal === null) return res.status(400).json({ error: 'Enter your current prepaid balance (kWh)' });
    const du = pos(b.daily_use);
    if (!du) return res.status(400).json({ error: 'Enter your usual daily electricity use (kWh/day)' });
    balance = bal;
    dailyUse = du;
  } else {
    const used = nonNeg(b.used_this_month);
    if (used === null) return res.status(400).json({ error: 'Enter water used so far this month (m³)' });
    const mu = pos(b.monthly_use);
    if (!mu) return res.status(400).json({ error: 'Enter your usual monthly water use (m³)' });
    const dd = parseInt(b.due_day, 10);
    if (!Number.isInteger(dd) || dd < 1 || dd > 28) {
      return res.status(400).json({ error: 'Enter a monthly bill due day between 1 and 28' });
    }
    usedThisMonth = used;
    monthlyUse = mu;
    dueDay = dd;
  }

  const created = db.meters.create({
    user_id: req.userId,
    type: b.type,
    name,
    meter_no: String(b.meter_no || '').trim().slice(0, 30) || null,
    balance,
    balance_at: now(),
    daily_use: dailyUse,
    monthly_use: monthlyUse,
    used_this_month: usedThisMonth,
    due_day: dueDay,
  });

  db.readings.create({
    meter_id: created.id,
    value: created.type === 'electricity' ? created.balance : created.used_this_month,
    note: 'Initial reading',
  });

  res.status(201).json(view(created));
});

router.patch('/:id', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  const b = req.body || {};
  const nb = nonNeg(b.balance);
  const bal = nb !== null ? nb : m.type === 'electricity' ? current(m) : m.balance;

  let dueDay = m.due_day;
  if (b.due_day !== undefined && b.due_day !== '') {
    const dd = parseInt(b.due_day, 10);
    if (!Number.isInteger(dd) || dd < 1 || dd > 28) {
      return res.status(400).json({ error: 'Enter a monthly bill due day between 1 and 28' });
    }
    dueDay = dd;
  }

  const updated = db.meters.update(m.id, {
    name: String(b.name || '').trim().slice(0, 60) || m.name,
    meter_no: b.meter_no !== undefined ? (String(b.meter_no || '').trim().slice(0, 30) || null) : m.meter_no,
    balance: bal,
    balance_at: now(),
    daily_use: b.daily_use !== undefined ? (pos(b.daily_use) || m.daily_use) : m.daily_use,
    monthly_use: b.monthly_use !== undefined ? (pos(b.monthly_use) || m.monthly_use) : m.monthly_use,
    due_day: dueDay,
    used_this_month: b.used_this_month !== undefined ? (nonNeg(b.used_this_month) ?? m.used_this_month) : m.used_this_month,
  });
  res.json(view(updated));
});

router.delete('/:id', (req, res) => {
  const deleted = db.meters.deleteOwned(req.params.id, req.userId);
  deleted ? res.status(204).end() : res.status(404).json({ error: 'Meter not found' });
});

router.get('/:id/readings', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  res.json(db.readings.listByMeter(m.id, 30));
});

router.post('/:id/readings', (req, res) => {
  const m = own(req);
  if (!m) return res.status(404).json({ error: 'Meter not found' });
  const b = req.body || {};
  const val = nonNeg(b.value);
  if (val === null) {
    return res.status(400).json({ error: m.type === 'electricity' ? 'Enter a valid kWh balance' : 'Enter a valid m³ reading' });
  }

  let observedDaily = null;
  if (m.type === 'electricity') {
    const prevReadings = db.readings.listByMeter(m.id, 1);
    const prev = prevReadings[0];
    if (prev && prev.value > val) {
      const elapsedDays = (Date.now() - Date.parse(prev.created_at)) / DAY;
      if (elapsedDays >= 0.25) {
        observedDaily = round((prev.value - val) / elapsedDays, 2);
      }
    }
  }

  const reading = db.readings.create({
    meter_id: m.id,
    value: round(val, 2),
    note: b.note ? String(b.note).trim() : null,
  });

  const patch = m.type === 'electricity'
    ? {
        balance: round(val, 2),
        balance_at: now(),
        ...(b.update_daily_use && observedDaily && observedDaily >= 0.1 ? { daily_use: observedDaily } : {}),
      }
    : { used_this_month: round(val, 2) };

  const updated = db.meters.update(m.id, patch);
  res.status(201).json({ reading, observed_daily_use: observedDaily, meter: view(updated) });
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
  if (!elecUnitsFromAmount(1, req.userId)) {
    return res.status(400).json({ error: 'Configure an electricity tariff rate first' });
  }
  let amount = pos(req.body && req.body.amount_ghs);
  let units = pos(req.body && req.body.units);
  if (!amount && !units) return res.status(400).json({ error: 'Enter an amount in GH₵ or units in kWh' });
  if (!units) units = elecUnitsFromAmount(amount, req.userId);
  else amount = elecCostFromUnits(units, req.userId);
  if (!(units > 0) || units > 10000) return res.status(400).json({ error: 'Enter a valid unit amount (up to 10,000 kWh)' });

  const updated = db.meters.update(m.id, { balance: current(m) + units, balance_at: now() });
  const purchase = db.purchases.create({
    meter_id: m.id,
    amount_ghs: round(amount),
    units: round(units),
    note: req.body && req.body.note ? String(req.body.note).trim() : null,
    created_at: safeIsoDate(req.body && req.body.purchased_at),
  });
  res.status(201).json({ units: round(units), amount_ghs: round(amount), purchase, meter: view(updated) });
});

// Records the water bill as paid and starts a new month.
router.post('/:id/pay-bill', (req, res) => {
  const m = own(req);
  if (!m || m.type !== 'water') return res.status(404).json({ error: 'Water meter not found' });
  const customAmount = pos(req.body && req.body.amount_ghs);
  const amount = customAmount || waterBill(Math.max(m.used_this_month, m.monthly_use), req.userId);
  if (!(amount > 0)) return res.status(400).json({ error: 'Enter the payment amount in GH₵' });

  const purchase = db.purchases.create({
    meter_id: m.id,
    amount_ghs: round(amount),
    units: round(m.used_this_month, 2),
    note: req.body && req.body.note ? String(req.body.note).trim() : 'GWCL Bill Payment',
    created_at: now(),
  });
  const updated = db.meters.update(m.id, { used_this_month: 0 });
  db.readings.create({ meter_id: m.id, value: 0, note: 'New billing cycle after payment' });
  res.json({ purchase, meter: view(updated) });
});

module.exports = { router, view };
