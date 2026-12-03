const cron = require('node-cron');
const db = require('./db');
const { view } = require('./meters');
const sendSms = require('./sms');

// Plain "GHS" and no special characters keep each message in one cheap SMS segment.
async function run() {
  const rows = db.prepare(`
    SELECT m.*, u.phone, a.low_days, a.due_days
    FROM meters m JOIN users u ON u.id = m.user_id JOIN alert_settings a ON a.user_id = u.id
    WHERE a.enabled = 1 AND a.channel = 'sms'`).all();
  for (const m of rows) {
    const v = view(m);
    let msg = null;
    if (m.type === 'electricity' && v.days_left <= m.low_days)
      msg = `Kanea: your electricity (${m.name}) runs out in about ${Math.max(0, Math.round(v.days_left))} day(s). Time to buy credit.`;
    if (m.type === 'water' && v.days_to_due >= 0 && v.days_to_due <= m.due_days)
      msg = `Kanea: your water bill (${m.name}) is due in ${v.days_to_due} day(s). Estimated GHS ${v.estimated_bill.toFixed(2)}.`;
    if (!msg) continue;
    if (m.last_alert_at && Date.now() - Date.parse(m.last_alert_at) < 20 * 36e5) continue; // at most one a day
    try {
      await sendSms(m.phone, msg);
      db.prepare('UPDATE meters SET last_alert_at = ? WHERE id = ?').run(new Date().toISOString(), m.id);
    } catch (e) {
      console.error('SMS failed:', e.message);
    }
  }
}

const start = () => cron.schedule('0 8 * * *', run, { timezone: 'Africa/Accra' });
module.exports = { start, run };
