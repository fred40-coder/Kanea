import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePurchaseForecast,
  calculatePurchaseRunOut,
  statusFromDays,
  waterDailyUseFromMonthly,
} from './forecast.ts';

test('calculates electricity purchase finish date and combined meter run-out date', () => {
  const purchasedAt = '2026-12-01T12:00:00.000Z';
  const now = '2026-12-01T12:00:00.000Z';
  const res = calculatePurchaseForecast({
    currentBalance: 10,
    addedUnits: 40,
    dailyRate: 5,
    purchasedAt,
    now,
  });

  assert.equal(res.addedDays, 8);
  assert.equal(res.newBalance, 50);
  assert.equal(res.totalDaysLeft, 10);
  assert.equal(res.purchaseFinishOn, '2026-12-09T12:00:00.000Z');
  assert.equal(res.meterFinishOn, '2026-12-11T12:00:00.000Z');
  assert.equal(res.status, 'green');
});

test('calculates water daily rate from monthly usage and predicts water finish date', () => {
  const dailyWater = waterDailyUseFromMonthly(9);
  assert.equal(dailyWater, 0.3);

  const res = calculatePurchaseForecast({
    currentBalance: 1.5,
    addedUnits: 3,
    dailyRate: dailyWater,
    purchasedAt: '2026-12-01T00:00:00.000Z',
    now: '2026-12-01T00:00:00.000Z',
  });

  assert.equal(res.addedDays, 10);
  assert.equal(res.newBalance, 4.5);
  assert.equal(res.totalDaysLeft, 15);
  assert.equal(res.purchaseFinishOn, '2026-12-11T00:00:00.000Z');
  assert.equal(res.meterFinishOn, '2026-12-16T00:00:00.000Z');
});

test('computes historical purchase finish status accurately', () => {
  const past = calculatePurchaseRunOut({
    units: 10,
    dailyRate: 5,
    purchasedAt: '2026-11-20T00:00:00.000Z',
    now: '2026-12-04T00:00:00.000Z',
  });
  assert.equal(past.daysLasted, 2);
  assert.equal(past.estimatedFinishOn, '2026-11-22T00:00:00.000Z');
  assert.equal(past.isFinished, true);

  const active = calculatePurchaseRunOut({
    units: 50,
    dailyRate: 5,
    purchasedAt: '2026-12-01T00:00:00.000Z',
    now: '2026-12-04T00:00:00.000Z',
  });
  assert.equal(active.daysLasted, 10);
  assert.equal(active.estimatedFinishOn, '2026-12-11T00:00:00.000Z');
  assert.equal(active.isFinished, false);
});

test('statusFromDays classifies green, amber, and red thresholds', () => {
  assert.equal(statusFromDays(8), 'green');
  assert.equal(statusFromDays(5), 'amber');
  assert.equal(statusFromDays(1.5), 'red');
});
