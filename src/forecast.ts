const DAY_MS = 86_400_000;

export const roundNum = (n: number, decimals = 2): number =>
  +Number(n || 0).toFixed(decimals);

export function waterDailyUseFromMonthly(monthlyUseM3: number, explicitDailyUse = 0): number {
  if (Number.isFinite(explicitDailyUse) && explicitDailyUse > 0 && explicitDailyUse !== 1) {
    return Math.max(0.02, explicitDailyUse);
  }
  const monthly = Number.isFinite(monthlyUseM3) && monthlyUseM3 > 0 ? monthlyUseM3 : 1;
  return Math.max(0.02, monthly / 30);
}

export interface PurchaseForecastInput {
  currentBalance: number;
  addedUnits: number;
  dailyRate: number;
  purchasedAt?: Date | string | number;
  now?: Date | string | number;
}

export interface PurchaseForecastResult {
  addedUnits: number;
  dailyRate: number;
  addedDays: number;
  newBalance: number;
  totalDaysLeft: number;
  purchaseFinishOn: string;
  meterFinishOn: string;
  status: 'green' | 'amber' | 'red';
}

function toTimestamp(val?: Date | string | number): number {
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? Date.now() : val.getTime();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

export function statusFromDays(days: number): 'green' | 'amber' | 'red' {
  if (days > 7) return 'green';
  if (days > 2) return 'amber';
  return 'red';
}

export function calculatePurchaseForecast(input: PurchaseForecastInput): PurchaseForecastResult {
  const safeBalance = Math.max(0, Number(input.currentBalance) || 0);
  const safeAdded = Math.max(0, Number(input.addedUnits) || 0);
  const safeDaily = Math.max(0.02, Number(input.dailyRate) || 0.02);
  const purchaseTime = toTimestamp(input.purchasedAt);
  const nowTime = toTimestamp(input.now);

  const addedDays = roundNum(safeAdded / safeDaily, 1);
  const newBalance = roundNum(safeBalance + safeAdded, 2);
  const totalDaysLeft = roundNum(newBalance / safeDaily, 1);

  const purchaseFinishOn = new Date(purchaseTime + (safeAdded / safeDaily) * DAY_MS).toISOString();
  const baseMeterTime = Math.max(nowTime, purchaseTime);
  const meterFinishOn = new Date(baseMeterTime + (newBalance / safeDaily) * DAY_MS).toISOString();

  return {
    addedUnits: roundNum(safeAdded, 2),
    dailyRate: roundNum(safeDaily, 2),
    addedDays,
    newBalance,
    totalDaysLeft,
    purchaseFinishOn,
    meterFinishOn,
    status: statusFromDays(totalDaysLeft),
  };
}

export interface PurchaseRunOutInput {
  units: number;
  dailyRate: number;
  purchasedAt: Date | string | number;
  now?: Date | string | number;
}

export interface PurchaseRunOutResult {
  daysLasted: number;
  estimatedFinishOn: string;
  isFinished: boolean;
}

export function calculatePurchaseRunOut(input: PurchaseRunOutInput): PurchaseRunOutResult {
  const safeUnits = Math.max(0, Number(input.units) || 0);
  const safeDaily = Math.max(0.02, Number(input.dailyRate) || 0.02);
  const startMs = toTimestamp(input.purchasedAt);
  const nowMs = toTimestamp(input.now);
  const days = safeUnits / safeDaily;
  const finishMs = startMs + days * DAY_MS;

  return {
    daysLasted: roundNum(days, 1),
    estimatedFinishOn: new Date(finishMs).toISOString(),
    isFinished: finishMs <= nowMs,
  };
}
