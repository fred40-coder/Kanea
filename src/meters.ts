import express, { type Response } from 'express';
import { store, type AppMeter } from './db/store.ts';
import type { AuthRequest } from './middleware/auth.ts';
import {
  elecCostFromUnits,
  elecUnitsFromAmount,
  waterBill,
  waterBreakdown,
  waterCostFromUnits,
  waterUnitsFromAmount,
} from './tariff.ts';
import { calculatePurchaseForecast, statusFromDays, waterDailyUseFromMonthly } from './forecast.ts';

export const metersRouter = express.Router();

const DAY = 864e5;
const pos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const nonNeg = (v: unknown) => {
  const n = Number(v);
  return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? n : null;
};
const round = (n: number, d = 2) => +Number(n).toFixed(d);

export const meterDailyRate = (m: AppMeter) =>
  m.type === 'electricity'
    ? Math.max(0.05, m.dailyUse)
    : waterDailyUseFromMonthly(m.monthlyUse, m.dailyUse);

export const currentBalance = (m: AppMeter) =>
  Math.max(0, m.balance - meterDailyRate(m) * ((Date.now() - m.balanceAt.getTime()) / DAY));

const status = statusFromDays;

function dueDate(day: number) {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth() + (n.getDate() > day ? 1 : 0), day, 23, 59);
}

function safeDate(input: unknown): Date {
  if (!input) return new Date();
  const d = new Date(String(input));
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export async function viewMeter(m: AppMeter) {
  const base = { id: m.id, type: m.type, name: m.name, meter_no: m.meterNo };
  if (m.type === 'electricity') {
    const bal = currentBalance(m);
    const days = bal / Math.max(0.05, m.dailyUse);
    return {
      ...base,
      daily_use: m.dailyUse,
      balance_kwh: round(bal, 1),
      days_left: round(days, 1),
      runs_out_on: new Date(Date.now() + days * DAY).toISOString(),
      status: status(days),
    };
  }

  const nowDate = new Date();
  const due = dueDate(m.dueDay);
  const daysToDue = Math.floor((due.getTime() - Date.now()) / DAY);
  const daysInMonth = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate();
  const dayOfMonth = Math.max(1, nowDate.getDate());
  const paceM3 = m.usedThisMonth > 0 ? round((m.usedThisMonth / dayOfMonth) * daysInMonth, 2) : m.monthlyUse;
  const projectedM3 = Math.max(m.usedThisMonth, m.monthlyUse, m.usedThisMonth > 0 ? paceM3 : 0);

  const [billSoFar, estimatedBill, breakdown, projectedBreakdown] = await Promise.all([
    waterBill(m.usedThisMonth, m.userId),
    waterBill(projectedM3, m.userId),
    waterBreakdown(m.usedThisMonth, m.userId),
    waterBreakdown(projectedM3, m.userId),
  ]);

  const waterBal = round(currentBalance(m), 2);
  const waterDaily = round(meterDailyRate(m), 2);
  const waterDaysLeft = waterBal > 0 ? round(waterBal / waterDaily, 1) : 0;
  const waterRunsOutOn = waterBal > 0 ? new Date(Date.now() + (waterBal / waterDaily) * DAY).toISOString() : null;

  return {
    ...base,
    used_m3: round(m.usedThisMonth, 2),
    monthly_use: m.monthlyUse,
    pace_m3: paceM3,
    due_day: m.dueDay,
    bill_so_far: round(billSoFar),
    estimated_bill: round(estimatedBill),
    breakdown,
    projected_breakdown: projectedBreakdown,
    due_on: due.toISOString(),
    days_to_due: daysToDue,
    water_balance_m3: waterBal,
    water_daily_m3: waterDaily,
    water_days_left: waterDaysLeft,
    water_runs_out_on: waterRunsOutOn,
    status: waterBal > 0 ? status(Math.min(daysToDue, waterDaysLeft)) : status(daysToDue),
  };
}

metersRouter.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const list = await store.meters.listByUser(req.userId!);
    const views = await Promise.all(list.map(viewMeter));
    res.json(views);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load meters' });
  }
});

metersRouter.post('/', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {};
    if (!['electricity', 'water'].includes(b.type)) {
      return res.status(400).json({ error: 'Choose electricity or water' });
    }
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return res.status(400).json({ error: 'Give the meter a name' });

    const count = await store.meters.countByUser(req.userId!);
    if (count >= 10) {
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

    const created = await store.meters.create({
      userId: req.userId!,
      type: b.type,
      name,
      meterNo: String(b.meter_no || '').trim().slice(0, 30) || null,
      balance,
      balanceAt: new Date(),
      dailyUse,
      monthlyUse,
      usedThisMonth,
      dueDay,
    });

    await store.readings.create({
      meterId: created.id,
      value: created.type === 'electricity' ? created.balance : created.usedThisMonth,
      note: 'Initial reading',
    });

    res.status(201).json(await viewMeter(created));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create meter' });
  }
});

metersRouter.patch('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m) return res.status(404).json({ error: 'Meter not found' });
    const b = req.body || {};
    const nb = nonNeg(b.balance);
    const bal = nb !== null ? nb : m.type === 'electricity' ? currentBalance(m) : m.balance;

    let dueDay = m.dueDay;
    if (b.due_day !== undefined && b.due_day !== '') {
      const dd = parseInt(b.due_day, 10);
      if (!Number.isInteger(dd) || dd < 1 || dd > 28) {
        return res.status(400).json({ error: 'Enter a monthly bill due day between 1 and 28' });
      }
      dueDay = dd;
    }

    const updated = await store.meters.update(m.id, {
      name: String(b.name || '').trim().slice(0, 60) || m.name,
      meterNo: b.meter_no !== undefined ? (String(b.meter_no || '').trim().slice(0, 30) || null) : m.meterNo,
      balance: bal,
      balanceAt: new Date(),
      dailyUse: b.daily_use !== undefined ? (pos(b.daily_use) || m.dailyUse) : m.dailyUse,
      monthlyUse: b.monthly_use !== undefined ? (pos(b.monthly_use) || m.monthlyUse) : m.monthlyUse,
      dueDay,
      usedThisMonth: b.used_this_month !== undefined ? (nonNeg(b.used_this_month) ?? m.usedThisMonth) : m.usedThisMonth,
    });

    res.json(await viewMeter(updated!));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update meter' });
  }
});

metersRouter.delete('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const deleted = await store.meters.deleteOwned(id, req.userId!);
    deleted ? res.status(204).end() : res.status(404).json({ error: 'Meter not found' });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete meter' });
  }
});

metersRouter.get('/:id/readings', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m) return res.status(404).json({ error: 'Meter not found' });
    res.json(await store.readings.listByMeter(m.id, 30));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load readings' });
  }
});

metersRouter.post('/:id/readings', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m) return res.status(404).json({ error: 'Meter not found' });
    const b = req.body || {};
    const val = nonNeg(b.value);
    if (val === null) {
      return res.status(400).json({ error: m.type === 'electricity' ? 'Enter a valid kWh balance' : 'Enter a valid m³ reading' });
    }

    let observedDaily: number | null = null;
    if (m.type === 'electricity') {
      const prevReadings = await store.readings.listByMeter(m.id, 1);
      const prev = prevReadings[0];
      if (prev && prev.value > val) {
        const elapsedDays = (Date.now() - Date.parse(prev.created_at)) / DAY;
        if (elapsedDays >= 0.25) {
          observedDaily = round((prev.value - val) / elapsedDays, 2);
        }
      }
    }

    const reading = await store.readings.create({
      meterId: m.id,
      value: round(val, 2),
      note: b.note ? String(b.note).trim() : null,
    });

    const patch =
      m.type === 'electricity'
        ? {
            balance: round(val, 2),
            balanceAt: new Date(),
            ...(b.update_daily_use && observedDaily && observedDaily >= 0.1 ? { dailyUse: observedDaily } : {}),
          }
        : { usedThisMonth: round(val, 2) };

    const updated = await store.meters.update(m.id, patch);
    res.status(201).json({ reading, observed_daily_use: observedDaily, meter: await viewMeter(updated!) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save reading' });
  }
});

metersRouter.get('/:id/purchases', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m) return res.status(404).json({ error: 'Meter not found' });
    res.json(await store.purchases.listByMeter(m.id, 100));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load purchases' });
  }
});

metersRouter.post('/:id/purchases', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m) return res.status(404).json({ error: 'Meter not found' });

    const isElec = m.type === 'electricity';
    const unitLabel = isElec ? 'kWh' : 'm³';
    const hasRate = isElec
      ? await elecUnitsFromAmount(1, req.userId!)
      : await waterUnitsFromAmount(1, req.userId!);
    if (!hasRate) {
      return res.status(400).json({ error: `Configure ${isElec ? 'an electricity' : 'a water'} tariff rate first` });
    }

    let amount = pos(req.body && req.body.amount_ghs);
    let units = pos(req.body && req.body.units);
    if (!amount && !units) {
      return res.status(400).json({ error: `Enter an amount in GH₵ or units in ${unitLabel}` });
    }
    if (!units) {
      units = isElec
        ? await elecUnitsFromAmount(amount, req.userId!)
        : await waterUnitsFromAmount(amount, req.userId!);
    } else {
      amount = isElec
        ? await elecCostFromUnits(units, req.userId!)
        : await waterCostFromUnits(units, req.userId!);
    }
    if (!(units > 0) || units > 10000) {
      return res.status(400).json({ error: `Enter a valid unit amount (up to 10,000 ${unitLabel})` });
    }

    const purchasedAt = safeDate(req.body && req.body.purchased_at);
    const prevBalance = currentBalance(m);
    const forecast = calculatePurchaseForecast({
      currentBalance: prevBalance,
      addedUnits: units,
      dailyRate: meterDailyRate(m),
      purchasedAt,
    });

    const updated = await store.meters.update(m.id, {
      balance: round(prevBalance + units, 2),
      balanceAt: new Date(),
    });
    const purchase = await store.purchases.create({
      meterId: m.id,
      amountGhs: round(amount),
      units: round(units),
      note: req.body && req.body.note ? String(req.body.note).trim() : null,
      createdAt: purchasedAt,
    });

    res.status(201).json({
      units: round(units),
      amount_ghs: round(amount),
      purchase: {
        ...purchase,
        days_lasted: forecast.addedDays,
        estimated_finish_on: forecast.purchaseFinishOn,
        daily_rate: forecast.dailyRate,
      },
      forecast: {
        purchase_finish_on: forecast.purchaseFinishOn,
        meter_finish_on: forecast.meterFinishOn,
        days_lasted: forecast.addedDays,
        total_days_left: forecast.totalDaysLeft,
        daily_rate: forecast.dailyRate,
      },
      meter: await viewMeter(updated!),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record purchase' });
  }
});

metersRouter.post('/:id/pay-bill', async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Water meter not found' });
    const m = await store.meters.findOwned(id, req.userId!);
    if (!m || m.type !== 'water') return res.status(404).json({ error: 'Water meter not found' });
    const customAmount = pos(req.body && req.body.amount_ghs);
    const amount = customAmount || (await waterBill(Math.max(m.usedThisMonth, m.monthlyUse), req.userId!));
    if (!(amount > 0)) return res.status(400).json({ error: 'Enter the payment amount in GH₵' });

    const purchase = await store.purchases.create({
      meterId: m.id,
      amountGhs: round(amount),
      units: round(m.usedThisMonth, 2),
      note: req.body && req.body.note ? String(req.body.note).trim() : 'GWCL Bill Payment',
      createdAt: new Date(),
    });
    const updated = await store.meters.update(m.id, { usedThisMonth: 0 });
    await store.readings.create({ meterId: m.id, value: 0, note: 'New billing cycle after payment' });

    res.json({ purchase, meter: await viewMeter(updated!) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record water bill payment' });
  }
});
