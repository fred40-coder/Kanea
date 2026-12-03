const cron = require('node-cron');
const db = require('./db');
const { view } = require('./meters');
const sendSms = require('./sms');

// Plain "GHS" and no special characters keep each message in one cheap SMS segment.
async function run() {
  const rows = db.meters.listForSmsAlerts();
  for (const m of rows) {
    const v = view(m);
    let msg = null;
    if (m.type === 'electricity' && v.days_left <= m.low_days) {
      msg = `Kanea: your electricity (${m.name}) runs out in about ${Math.max(0, Math.round(v.days_left))} day(s). Time to buy credit.`;
    }
    if (m.type === 'water' && v.days_to_due >= 0 && v.days_to_due <= m.due_days) {
      msg = `Kanea: your water bill (${m.name}) is due in ${v.days_to_due} day(s). Estimated GHS ${v.estimated_bill.toFixed(2)}.`;
    }
    if (!msg) continue;
    if (m.last_alert_at && Date.now() - Date.parse(m.last_alert_at) < 20 * 36e5) continue;
    try {
      await sendSms(m.phone, msg);
      db.meters.update(m.id, { last_alert_at: new Date().toISOString() });
    } catch (e) {
      console.error('SMS failed:', e.message);
    }
  }
}

function evaluateUserAlerts(userId) {
  const settings = db.alerts.getByUser(userId);
  if (!settings.enabled) return [];
  const meters = db.meters.listByUser(userId).map(view);
  const feed = [];

  for (const m of meters) {
    if (m.type === 'electricity' && m.days_left <= settings.low_days) {
      const daysRounded = Math.max(0, Math.round(m.days_left * 10) / 10);
      feed.push({
        meter_id: m.id,
        meter_name: m.name,
        type: 'electricity',
        severity: m.days_left <= 1.5 ? 'red' : 'amber',
        title: `${m.name} credit running low`,
        message: daysRounded < 1
          ? `Less than 1 day remaining (${m.balance_kwh} kWh left). Top up soon to avoid disconnection.`
          : `About ${daysRounded} days left (${m.balance_kwh} kWh at ${m.daily_use} kWh/day).`,
      });
    }
    if (m.type === 'water' && m.days_to_due >= 0 && m.days_to_due <= settings.due_days) {
      feed.push({
        meter_id: m.id,
        meter_name: m.name,
        type: 'water',
        severity: m.days_to_due <= 2 ? 'red' : 'amber',
        title: `${m.name} water bill due soon`,
        message: `Estimated bill GH₵ ${m.estimated_bill.toFixed(2)} is due in ${m.days_to_due} day(s).`,
      });
    }
  }
  return feed;
}

const start = () => cron.schedule('0 8 * * *', run, { timezone: 'Africa/Accra' });
module.exports = { start, run, evaluateUserAlerts };
