const db = require('./db');

const bands = (type) => db.tariffs.listByType(type);

const elecRate = () => (bands('electricity')[0] || { rate_ghs: 2.04 }).rate_ghs;

// Tiered water bill: each band charges only the m3 that fall inside it.
function waterBill(m3) {
  let total = 0;
  for (const b of bands('water')) {
    const hi = b.band_to == null ? Infinity : b.band_to;
    if (m3 > b.band_from) total += (Math.min(m3, hi) - b.band_from) * b.rate_ghs;
  }
  return total;
}

function waterBreakdown(m3) {
  return bands('water').map((b) => {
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

module.exports = { bands, elecRate, waterBill, waterBreakdown };
