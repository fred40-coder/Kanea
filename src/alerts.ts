import cron from 'node-cron';
import { repo, type DbMeter } from './db/repository.ts';
import type { DbUser } from './db/users.ts';
import { viewMeter } from './meters.ts';
import sendSms from './sms.ts';

function buildAlertMessage(m: DbMeter, v: Awaited<ReturnType<typeof viewMeter>>) {
  if (m.type === 'electricity' && 'days_left' in v) {
    return `Kanea: your electricity (${m.name}) runs out in about ${Math.max(0, Math.round(v.days_left))} day(s). Time to buy credit.`;
  }
  const bill = 'estimated_bill' in v ? v.estimated_bill.toFixed(2) : '0.00';
  const days = 'days_to_due' in v ? v.days_to_due : 0;
  return `Kanea: your water bill (${m.name}) is due in ${days} day(s). Estimated GHS ${bill}.`;
}

export async function runAlertsCron() {
  try {
    const rows = await repo.meters.listForSmsAlerts();
    for (const row of rows) {
      const m = row.meter;
      if (!row.phone) continue;
      const v = await viewMeter(m);
      let triggered = false;
      if (m.type === 'electricity' && 'days_left' in v && v.days_left <= row.lowDays) triggered = true;
      if (m.type === 'water' && 'days_to_due' in v && v.days_to_due >= 0 && v.days_to_due <= row.dueDays) triggered = true;
      if (!triggered) continue;
      if (m.lastAlertAt && Date.now() - m.lastAlertAt.getTime() < 20 * 36e5) continue;

      const msg = buildAlertMessage(m, v);
      try {
        await sendSms(row.phone, msg);
        await repo.meters.update(m.id, { lastAlertAt: new Date() });
        await repo.notifications.create({ user_id: m.userId, channel: 'sms', message: msg, status: 'sent_sms' });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : 'SMS send failed';
        console.error('SMS failed:', message);
        await repo.notifications.create({
          user_id: m.userId,
          channel: 'sms',
          message: `${msg} (Error: ${message})`,
          status: 'failed',
        });
      }
    }
  } catch (err) {
    console.error('Alert cron run failed:', err);
  }
}

export async function evaluateUserAlerts(userId: number) {
  const settings = await repo.alerts.getByUser(userId);
  if (!settings.enabled) return [];
  const rawMeters = await repo.meters.listByUser(userId);
  const meters = await Promise.all(rawMeters.map(viewMeter));
  const feed: Array<{
    meter_id: number;
    meter_name: string;
    type: string;
    severity: string;
    title: string;
    message: string;
  }> = [];

  for (const m of meters) {
    if (m.type === 'electricity' && 'days_left' in m && m.days_left <= settings.low_days) {
      const daysRounded = Math.max(0, Math.round(m.days_left * 10) / 10);
      feed.push({
        meter_id: m.id,
        meter_name: m.name,
        type: 'electricity',
        severity: m.days_left <= 1.5 ? 'red' : 'amber',
        title: `${m.name} credit running low`,
        message:
          daysRounded < 1
            ? `Less than 1 day remaining (${m.balance_kwh} kWh left). Top up soon to avoid disconnection.`
            : `About ${daysRounded} days left (${m.balance_kwh} kWh at ${m.daily_use} kWh/day).`,
      });
    }
    if (m.type === 'water' && 'days_to_due' in m && m.days_to_due >= 0 && m.days_to_due <= settings.due_days) {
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

export async function checkAndDispatchUserAlerts(user: DbUser) {
  const settings = await repo.alerts.getByUser(user.id);
  if (!settings.enabled) {
    return { checked: 0, dispatched: 0, errors: [] as string[], message: 'Automatic alerts are disabled in settings.' };
  }

  const active = await evaluateUserAlerts(user.id);
  if (!active.length) {
    return { checked: 0, dispatched: 0, errors: [] as string[], message: 'All meters are currently above your alert thresholds.' };
  }

  let dispatched = 0;
  const errors: string[] = [];

  for (const item of active) {
    const rawMeter = await repo.meters.findOwned(item.meter_id, user.id);
    if (!rawMeter) continue;
    const msg = buildAlertMessage(rawMeter, await viewMeter(rawMeter));

    if (settings.channel === 'sms') {
      if (!user.phone) {
        errors.push(`${item.meter_name}: No phone number on account for SMS.`);
        continue;
      }
      try {
        await sendSms(user.phone, msg);
        await repo.meters.update(rawMeter.id, { lastAlertAt: new Date() });
        await repo.notifications.create({ user_id: user.id, channel: 'sms', message: msg, status: 'sent_sms' });
        dispatched += 1;
      } catch (err: unknown) {
        errors.push(`${item.meter_name}: ${err instanceof Error ? err.message : 'SMS failed'}`);
      }
    } else {
      await repo.meters.update(rawMeter.id, { lastAlertAt: new Date() });
      await repo.notifications.create({
        user_id: user.id,
        channel: 'app',
        message: `${item.title} — ${item.message}`,
        status: 'delivered_in_app',
      });
      dispatched += 1;
    }
  }

  return {
    checked: active.length,
    dispatched,
    errors,
    message:
      dispatched > 0
        ? `Dispatched ${dispatched} alert(s) via ${settings.channel.toUpperCase()}.`
        : errors[0] || 'No alerts dispatched.',
  };
}

export async function sendTestAlert(user: DbUser) {
  const settings = await repo.alerts.getByUser(user.id);
  const active = await evaluateUserAlerts(user.id);
  const msg = active.length
    ? `Kanea Alert: ${active[0].title} — ${active[0].message}`
    : `Kanea Test: Your alert channel (${settings.channel.toUpperCase()}) is active for ${user.name}.`;

  if (settings.channel === 'sms') {
    if (!user.phone) {
      const err = new Error('Add a phone number to your account before sending an SMS alert.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    try {
      await sendSms(user.phone, msg);
    } catch (smsErr: unknown) {
      const err = new Error(smsErr instanceof Error ? smsErr.message : 'SMS send failed') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    const notification = await repo.notifications.create({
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

  const notification = await repo.notifications.create({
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

export const startAlertsCron = () =>
  cron.schedule('0 8 * * *', () => {
    void runAlertsCron();
  }, { timezone: 'Africa/Accra' });
