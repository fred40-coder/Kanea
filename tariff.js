const db = require('./db');

const bands = (type) =>
  db.prepare('SELECT band_from, band_to, rate_ghs FROM tariffs WHERE type = ? ORDER BY band_from').all(type);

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

module.exports = { bands, elecRate, waterBill };
