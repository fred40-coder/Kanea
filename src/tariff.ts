import { store, type TariffBandView, type UserId } from './db/store.ts';

export const bands = (type: string, userId: UserId | null = null) =>
  store.tariffs.listByType(type, userId);

function tieredCharge(units: number, list: TariffBandView[]): number {
  let total = 0;
  for (const b of list) {
    const hi = b.band_to == null ? Infinity : b.band_to;
    if (units > b.band_from) {
      total += (Math.min(units, hi) - b.band_from) * b.rate_ghs;
    }
  }
  return total;
}

function unitsFromAmount(amountGhs: number, list: TariffBandView[]): number {
  if (!list.length) return 0;
  let remainingCost = Number(amountGhs) || 0;
  let totalUnits = 0;
  for (const b of list) {
    if (remainingCost <= 0) break;
    const width = b.band_to == null ? Infinity : Math.max(0, b.band_to - b.band_from);
    const maxBandCost = width === Infinity ? Infinity : width * b.rate_ghs;
    if (remainingCost <= maxBandCost) {
      totalUnits += remainingCost / b.rate_ghs;
      remainingCost = 0;
    } else {
      totalUnits += width;
      remainingCost -= maxBandCost;
    }
  }
  return totalUnits;
}

export async function elecUnitsFromAmount(amountGhs: number, userId: UserId | null = null): Promise<number> {
  return unitsFromAmount(amountGhs, await bands('electricity', userId));
}

export async function elecCostFromUnits(units: number, userId: UserId | null = null): Promise<number> {
  return tieredCharge(Number(units) || 0, await bands('electricity', userId));
}

export async function waterUnitsFromAmount(amountGhs: number, userId: UserId | null = null): Promise<number> {
  return unitsFromAmount(amountGhs, await bands('water', userId));
}

export async function waterCostFromUnits(m3: number, userId: UserId | null = null): Promise<number> {
  return tieredCharge(Number(m3) || 0, await bands('water', userId));
}

export async function waterBill(m3: number, userId: UserId | null = null): Promise<number> {
  return tieredCharge(Number(m3) || 0, await bands('water', userId));
}

export async function waterBreakdown(m3: number, userId: UserId | null = null) {
  const list = await bands('water', userId);
  return list.map((b) => {
    const hi = b.band_to == null ? Infinity : b.band_to;
    const usedInBand = m3 > b.band_from ? Math.min(m3, hi) - b.band_from : 0;
    return {
      band_from: b.band_from,
      band_to: b.band_to,
      rate_ghs: b.rate_ghs,
      note: b.note,
      units_m3: +usedInBand.toFixed(2),
      subtotal_ghs: +(usedInBand * b.rate_ghs).toFixed(2),
    };
  });
}
