const cron = require('node-cron');
const db = require('./db');
const { view } = require('./meters');
const sendSms = require('./sms');

// Plain "GHS" and no special characters keep each message in one cheap SMS segment.
function buildAlertMessage(m, v) {
  if (m.type === 'electricity') {
    return `Kanea: your electricity (${m.name}) runs out in about ${Math.max(0, Math.round(v.days_left))} day(s). Time to buy credit.`;
  }
  return `Kanea: your water bill (${m.name}) is due in ${v.days_to_due} day(s). Estimated GHS ${v.estimated_bill.toFixed(2)}.`;
}

async function run() {
  const rows = db.meters.listForSmsAlerts();
  for (const m of rows) {
    const v = view(m);
    let triggered = false;
    if (m.type === 'electricity' && v.days_left <= m.low_days) triggered = true;
    if (m.type === 'water' && v.days_to_due >= 0 && v.days_to_due <= m.due_days) triggered = true;
    if (!triggered) continue;
    if (m.last_alert_at && Date.now() - Date.parse(m.last_alert_at) < 20 * 36e5) continue;

    const msg = buildAlertMessage(m, v);
    try {
      await sendSms(m.phone, msg);
      db.meters.update(m.id, { last_alert_at: new Date().toISOString() });
      db.notifications.create({ user_id: m.user_id, channel: 'sms', message: msg, status: 'sent_sms' });
    } catch (e) {
      console.error('SMS failed:', e.message);
      db.notifications.create({ user_id: m.user_id, channel: 'sms', message: `${msg} (Error: ${e.message})`, status: 'failed' });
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

async function checkAndDispatchUserAlerts(user) {
  const settings = db.alerts.getByUser(user.id);
  if (!settings.enabled) {
    return { checked: 0, dispatched: 0, errors: [], message: 'Automatic alerts are disabled in settings.' };
  }

  const active = evaluateUserAlerts(user.id);
  if (!active.length) {
    return { checked: 0, dispatched: 0, errors: [], message: 'All meters are currently above your alert thresholds.' };
  }

  let dispatched = 0;
  const errors = [];

  for (const item of active) {
    const rawMeter = db.meters.findOwned(item.meter_id, user.id);
    if (!rawMeter) continue;
    const msg = buildAlertMessage(rawMeter, view(rawMeter));

    if (settings.channel === 'sms') {
      if (!user.phone) {
        errors.push(`${item.meter_name}: No phone number on account for SMS.`);
        continue;
      }
      try {
        await sendSms(user.phone, msg);
        db.meters.update(rawMeter.id, { last_alert_at: new Date().toISOString() });
        db.notifications.create({ user_id: user.id, channel: 'sms', message: msg, status: 'sent_sms' });
        dispatched += 1;
      } catch (err) {
        errors.push(`${item.meter_name}: ${err.message}`);
      }
    } else {
      db.meters.update(rawMeter.id, { last_alert_at: new Date().toISOString() });
      db.notifications.create({ user_id: user.id, channel: 'app', message: `${item.title} — ${item.message}`, status: 'delivered_in_app' });
      dispatched += 1;
    }
  }

  return {
    checked: active.length,
    dispatched,
    errors,
    message: dispatched > 0
      ? `Dispatched ${dispatched} alert(s) via ${settings.channel.toUpperCase()}.`
      : errors[0] || 'No alerts dispatched.',
  };
}

async function sendTestAlert(user) {
  const settings = db.alerts.getByUser(user.id);
  const active = evaluateUserAlerts(user.id);
  const msg = active.length
    ? `Kanea Alert: ${active[0].title} — ${active[0].message}`
    : `Kanea Test: Your alert channel (${settings.channel.toUpperCase()}) is active for ${user.name}.`;

  if (settings.channel === 'sms') {
    if (!user.phone) {
      const err = new Error('Add a phone number to your account before sending an SMS alert.');
      err.statusCode = 400;
      throw err;
    }
    try {
      await sendSms(user.phone, msg);
    } catch (smsErr) {
      const err = new Error(smsErr.message);
      err.statusCode = 400;
      throw err;
    }
    const notification = db.notifications.create({
      user_id: user.id,
      channel: 'sms',
      message: msg,
      status: 'sent_sms',
    });
    return {
      channel: 'sms',
      recipient: user.phone,
      sent_live: true,
      message: msg,
      notification,
    };
  }

  const notification = db.notifications.create({
    user_id: user.id,
    channel: 'app',
    message: msg,
    status: 'delivered_in_app',
  });

  return {
    channel: 'app',
    recipient: 'In-app alert log',
    sent_live: true,
    message: msg,
    notification,
  };
}

const start = () => cron.schedule('0 8 * * *', run, { timezone: 'Africa/Accra' });
module.exports = { start, run, evaluateUserAlerts, checkAndDispatchUserAlerts, sendTestAlert };
