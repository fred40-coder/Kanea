import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import firebaseConfig from './firebase-applet-config.json';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[Kanea] Session key initialized in memory');
}

import { store } from './src/db/store';
import {
  authRouter,
  normPhone,
  optionalUserId,
  phoneRe,
  publicUser,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth';
import { currentBalance, meterDailyRate, metersRouter, viewMeter } from './src/meters';
import { calculatePurchaseRunOut } from './src/forecast';
import { bands } from './src/tariff';
import {
  checkAndDispatchUserAlerts,
  evaluateUserAlerts,
  sendTestAlert,
  startAlertsCron,
} from './src/alerts';

const currentDir = (() => {
  try {
    if (typeof __dirname === 'string') return __dirname;
  } catch {
    // ignore in ESM
  }
  try {
    if (typeof import.meta?.url === 'string' && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // ignore
  }
  return process.cwd();
})();

const app = express();
app.set('trust proxy', 1);
const firebaseAuthOrigin = `https://${firebaseConfig.authDomain}`;
app.use(
  helmet({
    frameguard: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'script-src': [
          "'self'",
          'https://apis.google.com',
          'https://accounts.google.com',
          'https://www.gstatic.com',
          'https://www.googleapis.com',
          firebaseAuthOrigin,
        ],
        'connect-src': [
          "'self'",
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://www.googleapis.com',
          'https://apis.google.com',
          'https://accounts.google.com',
          'https://www.gstatic.com',
          firebaseAuthOrigin,
        ],
        'frame-src': [
          "'self'",
          'https://accounts.google.com',
          firebaseAuthOrigin,
        ],
        'img-src': ["'self'", 'data:', 'https:'],
        'style-src': ["'self'", 'https:', "'unsafe-inline'"],
        'font-src': ["'self'", 'https:', 'data:'],
        'frame-ancestors': null,
        'upgrade-insecure-requests': null,
      },
    },
  })
);
app.use(express.json({ limit: '24kb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 80, standardHeaders: true, legacyHeaders: false }), authRouter);

const same = (a: string, b: string) => {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

interface BandInput {
  band_from: unknown;
  band_to?: unknown;
  rate_ghs: unknown;
  note?: unknown;
}

function validateBands(list: unknown, unitLabel: string): string | null {
  if (!Array.isArray(list) || !list.length || list.length > 6) {
    return `Provide 1 to 6 ${unitLabel} tariff bands`;
  }
  for (const raw of list) {
    const b = raw as BandInput;
    const from = Number(b.band_from);
    const rate = Number(b.rate_ghs);
    const to = b.band_to === '' || b.band_to == null ? null : Number(b.band_to);
    if (!Number.isFinite(from) || from < 0 || !Number.isFinite(rate) || rate <= 0 || rate > 500) {
      return `Each ${unitLabel} band needs a valid start value and positive rate`;
    }
    if (to !== null && (!Number.isFinite(to) || to <= from)) {
      return `Upper limit must be greater than start ${unitLabel}`;
    }
  }
  return null;
}

function sanitizeBands(list: BandInput[]) {
  return list
    .map((b) => ({
      band_from: Number(b.band_from),
      band_to: b.band_to == null || b.band_to === '' ? null : Number(b.band_to),
      rate_ghs: +Number(b.rate_ghs).toFixed(4),
      note: b.note ? String(b.note).trim().slice(0, 60) : null,
    }))
    .sort((a, b) => a.band_from - b.band_from);
}

app.get('/api/health', (_req: Request, res: Response) => res.json({ ok: true }));

app.get('/api/tariffs', async (req: Request, res: Response) => {
  try {
    const uid = await optionalUserId(req);
    const [electricity, water] = await Promise.all([bands('electricity', uid), bands('water', uid)]);
    const isCustom = electricity.some((b) => b.is_custom) || water.some((b) => b.is_custom);
    res.json({
      electricity,
      water,
      is_custom: isCustom,
      note: isCustom
        ? 'Custom household rates active. Reset anytime to PURC benchmark rates.'
        : 'PURC residential benchmark rates (GH₵). Taxes and levies may vary on receipts.',
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load tariffs' });
  }
});

app.put('/api/my-tariffs', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { electricity_rate, electricity_bands, water_bands } = req.body || {};

    if (Array.isArray(electricity_bands)) {
      const err = validateBands(electricity_bands, 'kWh');
      if (err) return res.status(400).json({ error: err });
      await store.tariffs.replaceType('electricity', sanitizeBands(electricity_bands), req.userId!);
    } else if (electricity_rate !== undefined) {
      const r = Number(electricity_rate);
      if (!Number.isFinite(r) || r <= 0 || r > 500) {
        return res.status(400).json({ error: 'Enter a valid electricity rate (GH₵/kWh)' });
      }
      await store.tariffs.replaceType(
        'electricity',
        [{ band_from: 0, band_to: null, rate_ghs: +r.toFixed(4), note: 'Custom household rate per kWh' }],
        req.userId!
      );
    }

    if (Array.isArray(water_bands)) {
      const err = validateBands(water_bands, 'm³');
      if (err) return res.status(400).json({ error: err });
      await store.tariffs.replaceType('water', sanitizeBands(water_bands), req.userId!);
    }

    const [electricity, water] = await Promise.all([
      bands('electricity', req.userId!),
      bands('water', req.userId!),
    ]);
    res.json({
      electricity,
      water,
      is_custom: electricity.some((b) => b.is_custom) || water.some((b) => b.is_custom),
      note: 'Custom household rates active. Reset anytime to PURC benchmark rates.',
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save tariffs' });
  }
});

app.delete('/api/my-tariffs', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await store.tariffs.resetUserTariffs(req.userId!);
    const [electricity, water] = await Promise.all([
      bands('electricity', req.userId!),
      bands('water', req.userId!),
    ]);
    res.json({
      electricity,
      water,
      is_custom: false,
      note: 'PURC residential benchmark rates (GH₵). Taxes and levies may vary on receipts.',
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset tariffs' });
  }
});

app.put('/api/tariffs', async (req: Request, res: Response) => {
  try {
    if (!process.env.ADMIN_KEY || !same(req.get('x-admin-key') || '', process.env.ADMIN_KEY)) {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const { type, bands: list } = req.body || {};
    if (!['electricity', 'water'].includes(type)) {
      return res.status(400).json({ error: 'Send a valid type (electricity or water)' });
    }
    const err = validateBands(list, type === 'electricity' ? 'kWh' : 'm³');
    if (err) return res.status(400).json({ error: err });
    await store.tariffs.replaceType(type, sanitizeBands(list), null);
    res.json({ ok: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update global tariffs' });
  }
});

app.get('/api/me', requireAuth, (req: AuthRequest, res: Response) => res.json(publicUser(req.user!)));

app.patch('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {};
    const patch: { name?: string; phone?: string | null } = {};
    if (b.name !== undefined) {
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) return res.status(400).json({ error: 'Enter your name' });
      patch.name = name;
    }
    if (b.phone !== undefined && !req.user!.isGuest) {
      const raw = String(b.phone || '').trim();
      if (!raw) {
        patch.phone = null;
      } else {
        const ph = normPhone(raw);
        if (!phoneRe.test(ph)) return res.status(400).json({ error: 'Enter a valid phone number' });
        const existing = await store.users.findByPhone(ph);
        if (existing && existing.id !== req.userId) {
          return res.status(409).json({ error: 'That phone number is already registered' });
        }
        patch.phone = ph;
      }
    }
    const updated = await store.users.updateProfile(req.userId!, patch);
    res.json(publicUser(updated!));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update profile' });
  }
});

app.patch('/api/me/password', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.user!.isGuest) {
      return res.status(400).json({ error: 'Create an account first before setting a password' });
    }
    const b = req.body || {};
    const currentPassword = typeof b.current_password === 'string' ? b.current_password : '';
    const newPassword = typeof b.new_password === 'string' ? b.new_password : '';
    if (!currentPassword) {
      return res.status(400).json({ error: 'Enter your current password' });
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }
    await store.users.updatePassword(req.userId!, currentPassword, newPassword);
    res.json({ ok: true });
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode || 500;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'Failed to change password' });
  }
});

app.use('/api/meters', requireAuth, metersRouter);

app.get('/api/purchases', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [rawPurchases, rawMeters] = await Promise.all([
      store.purchases.listByUser(req.userId!),
      store.meters.listByUser(req.userId!),
    ]);
    const meterMap = new Map(rawMeters.map((m) => [m.id, m]));
    let list = rawPurchases;
    const { type, meter_id, q } = req.query;
    if (type === 'electricity' || type === 'water') {
      list = list.filter((p) => p.meter_type === type);
    }
    if (meter_id) {
      const mid = Number(meter_id);
      list = list.filter((p) => p.meter_id === mid);
    }
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.meter_name.toLowerCase().includes(term) ||
          (p.meter_no && p.meter_no.toLowerCase().includes(term)) ||
          (p.note && p.note.toLowerCase().includes(term))
      );
    }
    const enriched = list.slice(0, 200).map((p) => {
      const m = meterMap.get(p.meter_id);
      const dailyRate = m ? meterDailyRate(m) : p.meter_type === 'electricity' ? 1 : 0.3;
      const runOut = calculatePurchaseRunOut({
        units: p.units,
        dailyRate,
        purchasedAt: p.created_at,
      });
      return {
        ...p,
        daily_rate: +dailyRate.toFixed(2),
        days_lasted: runOut.daysLasted,
        estimated_finish_on: runOut.estimatedFinishOn,
        is_finished: runOut.isFinished,
      };
    });
    res.json(enriched);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load purchases' });
  }
});

app.patch('/api/purchases/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Purchase not found' });
    const existing = await store.purchases.findOwned(id, req.userId!);
    if (!existing) return res.status(404).json({ error: 'Purchase not found' });

    const b = req.body || {};
    const patch: { amountGhs?: number; units?: number; note?: string | null; createdAt?: Date } = {};

    if (b.amount_ghs !== undefined) {
      const amt = Number(b.amount_ghs);
      if (!Number.isFinite(amt) || amt <= 0) {
        return res.status(400).json({ error: 'Enter a valid amount in GH₵' });
      }
      patch.amountGhs = +amt.toFixed(2);
    }
    if (b.units !== undefined) {
      const units = Number(b.units);
      if (!Number.isFinite(units) || units < 0 || units > 10000) {
        return res.status(400).json({ error: 'Enter valid units' });
      }
      patch.units = +units.toFixed(2);
    }
    if (b.note !== undefined) {
      patch.note = b.note ? String(b.note).trim().slice(0, 100) : null;
    }
    if (b.created_at !== undefined) {
      const d = new Date(b.created_at);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid purchase date' });
      patch.createdAt = d;
    }

    const meter = await store.meters.findOwned(existing.meterId, req.userId!);
    if (meter && meter.type === 'electricity' && patch.units !== undefined && patch.units !== existing.units) {
      const delta = patch.units - existing.units;
      const liveBalance = currentBalance(meter);
      await store.meters.update(meter.id, {
        balance: Math.max(0, +(liveBalance + delta).toFixed(2)),
        balanceAt: new Date(),
      });
    }

    const updated = await store.purchases.update(existing.id, patch);
    res.json(updated);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update purchase' });
  }
});

app.delete('/api/purchases/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Purchase not found' });
    const deleted = await store.purchases.deleteOwned(id, req.userId!);
    deleted ? res.status(204).end() : res.status(404).json({ error: 'Purchase not found' });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove purchase' });
  }
});

app.get('/api/usage/summary', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [all, rawMeters] = await Promise.all([
      store.purchases.listByUser(req.userId!),
      store.meters.listByUser(req.userId!),
    ]);
    const userMeters = await Promise.all(rawMeters.map(viewMeter));

    const nowDate = new Date();
    const currentMonthKey = nowDate.toISOString().slice(0, 7);
    const prevDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
    const prevMonthKey = prevDate.toISOString().slice(0, 7);

    let thisMonthTotal = 0;
    let thisMonthElec = 0;
    let thisMonthWater = 0;
    let prevMonthTotal = 0;

    const monthlyBuckets = new Map<string, { month: string; label: string; electricity: number; water: number; total: number }>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleString('en-US', { month: 'short' });
      monthlyBuckets.set(key, { month: key, label, electricity: 0, water: 0, total: 0 });
    }

    for (const p of all) {
      const mKey = p.created_at.slice(0, 7);
      if (mKey === currentMonthKey) {
        thisMonthTotal += p.amount_ghs;
        if (p.meter_type === 'electricity') thisMonthElec += p.amount_ghs;
        else thisMonthWater += p.amount_ghs;
      } else if (mKey === prevMonthKey) {
        prevMonthTotal += p.amount_ghs;
      }
      const bucket = monthlyBuckets.get(mKey);
      if (bucket) {
        if (p.meter_type === 'electricity') bucket.electricity += p.amount_ghs;
        else bucket.water += p.amount_ghs;
        bucket.total += p.amount_ghs;
      }
    }

    let totalDailyKwh = 0;
    let totalBalanceKwh = 0;
    let projectedWaterBill = 0;
    for (const m of userMeters) {
      if (m.type === 'electricity' && 'daily_use' in m) {
        totalDailyKwh += m.daily_use;
        totalBalanceKwh += m.balance_kwh;
      } else if (m.type === 'water' && 'estimated_bill' in m) {
        projectedWaterBill += m.estimated_bill;
      }
    }

    res.json({
      this_month_ghs: +thisMonthTotal.toFixed(2),
      prev_month_ghs: +prevMonthTotal.toFixed(2),
      this_month_electricity_ghs: +thisMonthElec.toFixed(2),
      this_month_water_ghs: +thisMonthWater.toFixed(2),
      total_daily_kwh: +totalDailyKwh.toFixed(1),
      total_balance_kwh: +totalBalanceKwh.toFixed(1),
      projected_water_bill_ghs: +projectedWaterBill.toFixed(2),
      series: Array.from(monthlyBuckets.values()).map((b) => ({
        month: b.month,
        label: b.label,
        electricity: +b.electricity.toFixed(2),
        water: +b.water.toFixed(2),
        total: +b.total.toFixed(2),
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load usage summary' });
  }
});

app.get('/api/alerts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await store.alerts.getByUser(req.userId!));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load alerts' });
  }
});

app.put('/api/alerts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {};
    const clamp = (v: unknown, d: number) => Math.min(14, Math.max(1, parseInt(String(v), 10) || d));
    if (!['sms', 'app'].includes(b.channel)) {
      return res.status(400).json({ error: 'Choose SMS or In-app alerts' });
    }
    if (b.channel === 'sms' && (!req.user!.phone || req.user!.isGuest)) {
      return res.status(400).json({
        error: 'Create an account or sign in and save your phone number in Settings to enable SMS alerts, or use In-app alerts.',
      });
    }
    const updated = await store.alerts.updateByUser(req.userId!, {
      low_days: clamp(b.low_days, 3),
      due_days: clamp(b.due_days, 4),
      channel: b.channel,
      enabled: b.enabled ? 1 : 0,
    });
    res.json(updated);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update alert preferences' });
  }
});

app.get('/api/alerts/feed', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await evaluateUserAlerts(req.userId!));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to evaluate alerts' });
  }
});

app.get('/api/alerts/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await store.notifications.listByUser(req.userId!, 25));
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load alert log' });
  }
});

app.post('/api/alerts/history/read', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await store.notifications.markAllRead(req.userId!);
    res.json({ ok: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to mark alerts read' });
  }
});

app.post('/api/alerts/check', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const result = await checkAndDispatchUserAlerts(req.user!);
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to check alerts' });
  }
});

app.post('/api/alerts/test', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const result = await sendTestAlert(req.user!);
    res.json(result);
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 400) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid alert request' });
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send test alert' });
  }
});

app.use('/api', (_req: Request, res: Response) => res.status(404).json({ error: 'Not found' }));
app.get('/', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(currentDir, 'index.html'));
});
app.get('/index.html', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(currentDir, 'index.html'));
});
app.get('/app.js', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(currentDir, 'app.js'));
});
app.get('/style.css', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(currentDir, 'style.css'));
});
app.get('/firebase-bridge.js', (_req: Request, res: Response) => {
  res.type('application/javascript');
  res.sendFile(path.join(currentDir, 'pwa', 'firebase-bridge.js'));
});
app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
  res.type('application/manifest+json');
  res.sendFile(path.join(currentDir, 'pwa', 'manifest.webmanifest'));
});
app.get('/sw.js', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(currentDir, 'sw.js'));
});
app.get('/icon.svg', (_req: Request, res: Response) => res.sendFile(path.join(currentDir, 'pwa', 'icon.svg')));
app.get('/pwa-192x192.png', (_req: Request, res: Response) => res.sendFile(path.join(currentDir, 'pwa', 'pwa-192x192.png')));
app.get('/pwa-512x512.png', (_req: Request, res: Response) => res.sendFile(path.join(currentDir, 'pwa', 'pwa-512x512.png')));
app.get('/pwa-maskable-512x512.png', (_req: Request, res: Response) => res.sendFile(path.join(currentDir, 'pwa', 'pwa-maskable-512x512.png')));
app.get('/apple-touch-icon.png', (_req: Request, res: Response) => res.sendFile(path.join(currentDir, 'pwa', 'apple-touch-icon.png')));
app.get('/assets/kanea-logo.jpg', (_req: Request, res: Response) =>
  res.sendFile(path.join(currentDir, 'src', 'assets', 'images', 'kanea_adinkra_logo_1796289108499.jpg'))
);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

if (!process.env.VERCEL) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Kanea is running on http://0.0.0.0:${port}`);
    startAlertsCron();
  });
}

export default app;
