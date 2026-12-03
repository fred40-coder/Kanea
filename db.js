const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(process.env.DB_FILE || path.join(__dirname, 'data', 'kanea.json'));

function defaultTariffs() {
  return [
    { id: 1, type: 'electricity', band_from: 0, band_to: null, rate_ghs: 2.04, note: 'Residential prepaid benchmark rate per kWh' },
    { id: 2, type: 'water', band_from: 0, band_to: 5, rate_ghs: 5.99, note: 'Lifeline & Tier 1 (0–5 m³)' },
    { id: 3, type: 'water', band_from: 5, band_to: null, rate_ghs: 10.92, note: 'Standard residential (above 5 m³)' },
  ];
}

function initialState() {
  return {
    seq: { users: 0, meters: 0, purchases: 0, tariffs: 3 },
    users: [],
    meters: [],
    purchases: [],
    tariffs: defaultTariffs(),
    alert_settings: [],
  };
}

let state = initialState();

function loadFromDisk() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      state = {
        seq: parsed.seq || { users: 0, meters: 0, purchases: 0, tariffs: 3 },
        users: Array.isArray(parsed.users) ? parsed.users : [],
        meters: Array.isArray(parsed.meters) ? parsed.meters : [],
        purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
        tariffs: Array.isArray(parsed.tariffs) && parsed.tariffs.length ? parsed.tariffs : defaultTariffs(),
        alert_settings: Array.isArray(parsed.alert_settings) ? parsed.alert_settings : [],
      };
    }
  } catch (err) {
    console.warn('[Kanea] Could not load persisted data, starting fresh:', err.message);
  }
}

let writeScheduled = false;
function persist() {
  if (writeScheduled) return;
  writeScheduled = true;
  setImmediate(() => {
    writeScheduled = false;
    try {
      const dir = path.dirname(DATA_FILE);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.warn('[Kanea] Persist skipped:', err.message);
    }
  });
}

loadFromDisk();

const isoDaysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString();

const db = {
  users: {
    findById: (id) => {
      const u = state.users.find((x) => x.id === Number(id));
      return u ? { ...u } : null;
    },
    findByPhone: (phone) => {
      const u = state.users.find((x) => x.phone === String(phone));
      return u ? { ...u } : null;
    },
    create: ({ name, phone, password_hash, is_guest = false }) => {
      const id = ++state.seq.users;
      const user = {
        id,
        name,
        phone: phone || null,
        password_hash: password_hash || null,
        is_guest: Boolean(is_guest),
        created_at: new Date().toISOString(),
      };
      state.users.push(user);
      state.alert_settings.push({
        user_id: id,
        low_days: 3,
        due_days: 4,
        channel: 'sms',
        enabled: 1,
      });
      persist();
      return { ...user };
    },
    update: (id, patch) => {
      const u = state.users.find((x) => x.id === Number(id));
      if (!u) return null;
      if (patch.name !== undefined) u.name = patch.name;
      if (patch.phone !== undefined) u.phone = patch.phone;
      if (patch.password_hash !== undefined) u.password_hash = patch.password_hash;
      if (patch.is_guest !== undefined) u.is_guest = Boolean(patch.is_guest);
      persist();
      return { ...u };
    },
  },

  meters: {
    listByUser: (userId) =>
      state.meters
        .filter((m) => m.user_id === Number(userId))
        .sort((a, b) => a.id - b.id)
        .map((m) => ({ ...m })),
    countByUser: (userId) =>
      state.meters.filter((m) => m.user_id === Number(userId)).length,
    findOwned: (id, userId) => {
      const m = state.meters.find((x) => x.id === Number(id) && x.user_id === Number(userId));
      return m ? { ...m } : null;
    },
    create: (data) => {
      const id = ++state.seq.meters;
      const meter = {
        id,
        user_id: Number(data.user_id),
        type: data.type,
        name: data.name,
        meter_no: data.meter_no || null,
        balance: Number(data.balance ?? 0),
        balance_at: data.balance_at || new Date().toISOString(),
        daily_use: Number(data.daily_use ?? 6),
        monthly_use: Number(data.monthly_use ?? 8),
        used_this_month: Number(data.used_this_month ?? 0),
        due_day: Number(data.due_day ?? 11),
        last_alert_at: null,
      };
      state.meters.push(meter);
      persist();
      return { ...meter };
    },
    update: (id, patch) => {
      const m = state.meters.find((x) => x.id === Number(id));
      if (!m) return null;
      Object.assign(m, patch);
      persist();
      return { ...m };
    },
    deleteOwned: (id, userId) => {
      const mid = Number(id);
      const uid = Number(userId);
      const before = state.meters.length;
      state.meters = state.meters.filter((m) => !(m.id === mid && m.user_id === uid));
      if (state.meters.length === before) return false;
      state.purchases = state.purchases.filter((p) => p.meter_id !== mid);
      persist();
      return true;
    },
    listForSmsAlerts: () => {
      const rows = [];
      for (const m of state.meters) {
        const u = state.users.find((x) => x.id === m.user_id);
        const a = state.alert_settings.find((x) => x.user_id === m.user_id);
        if (u && u.phone && !u.is_guest && a && a.enabled === 1 && a.channel === 'sms') {
          rows.push({ ...m, phone: u.phone, low_days: a.low_days, due_days: a.due_days });
        }
      }
      return rows;
    },
  },

  purchases: {
    listByMeter: (meterId, limit = 100) =>
      state.purchases
        .filter((p) => p.meter_id === Number(meterId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .slice(0, limit)
        .map((p) => ({ ...p })),
    listByUser: (userId) => {
      const ownedMeters = new Map(
        state.meters.filter((m) => m.user_id === Number(userId)).map((m) => [m.id, m])
      );
      return state.purchases
        .filter((p) => ownedMeters.has(p.meter_id))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .map((p) => {
          const m = ownedMeters.get(p.meter_id);
          return {
            ...p,
            meter_name: m.name,
            meter_type: m.type,
            meter_no: m.meter_no,
          };
        });
    },
    create: ({ meter_id, amount_ghs, units, created_at }) => {
      const id = ++state.seq.purchases;
      const purchase = {
        id,
        meter_id: Number(meter_id),
        amount_ghs: Number(amount_ghs),
        units: Number(units),
        created_at: created_at || new Date().toISOString(),
      };
      state.purchases.push(purchase);
      persist();
      return { ...purchase };
    },
    deleteOwned: (purchaseId, userId) => {
      const pid = Number(purchaseId);
      const p = state.purchases.find((x) => x.id === pid);
      if (!p) return false;
      const m = state.meters.find((x) => x.id === p.meter_id && x.user_id === Number(userId));
      if (!m) return false;
      state.purchases = state.purchases.filter((x) => x.id !== pid);
      persist();
      return true;
    },
  },

  tariffs: {
    listByType: (type) =>
      state.tariffs
        .filter((t) => t.type === type)
        .sort((a, b) => a.band_from - b.band_from)
        .map((t) => ({ band_from: t.band_from, band_to: t.band_to, rate_ghs: t.rate_ghs, note: t.note })),
    replaceType: (type, list) => {
      state.tariffs = state.tariffs.filter((t) => t.type !== type);
      for (const b of list) {
        state.tariffs.push({
          id: ++state.seq.tariffs,
          type,
          band_from: Number(b.band_from),
          band_to: b.band_to == null ? null : Number(b.band_to),
          rate_ghs: Number(b.rate_ghs),
          note: b.note || null,
        });
      }
      persist();
    },
  },

  alerts: {
    getByUser: (userId) => {
      const a = state.alert_settings.find((x) => x.user_id === Number(userId));
      return a
        ? { low_days: a.low_days, due_days: a.due_days, channel: a.channel, enabled: a.enabled }
        : { low_days: 3, due_days: 4, channel: 'sms', enabled: 1 };
    },
    updateByUser: (userId, { low_days, due_days, channel, enabled }) => {
      let a = state.alert_settings.find((x) => x.user_id === Number(userId));
      if (!a) {
        a = { user_id: Number(userId), low_days, due_days, channel, enabled };
        state.alert_settings.push(a);
      } else {
        a.low_days = low_days;
        a.due_days = due_days;
        a.channel = channel;
        a.enabled = enabled;
      }
      persist();
      return { low_days: a.low_days, due_days: a.due_days, channel: a.channel, enabled: a.enabled };
    },
  },

  seedGuestWorkspace: () => {
    const guest = db.users.create({
      name: 'Guest Household',
      phone: null,
      password_hash: null,
      is_guest: true,
    });

    const m1 = db.meters.create({
      user_id: guest.id,
      type: 'electricity',
      name: 'Main House Prepaid',
      meter_no: 'P192-4481-09',
      balance: 68.4,
      balance_at: new Date().toISOString(),
      daily_use: 6.4,
    });

    const m2 = db.meters.create({
      user_id: guest.id,
      type: 'electricity',
      name: 'Studio & Outhouse',
      meter_no: 'P192-4481-14',
      balance: 11.2,
      balance_at: new Date().toISOString(),
      daily_use: 4.5,
    });

    const m3 = db.meters.create({
      user_id: guest.id,
      type: 'water',
      name: 'GWCL Home Supply',
      meter_no: 'W-0842-AC',
      monthly_use: 9.0,
      used_this_month: 5.4,
      due_day: Math.min(28, new Date().getDate() + 4),
    });

    const samplePurchases = [
      { meter_id: m1.id, amount_ghs: 150.0, units: 73.5, created_at: isoDaysAgo(2) },
      { meter_id: m2.id, amount_ghs: 50.0, units: 24.5, created_at: isoDaysAgo(6) },
      { meter_id: m1.id, amount_ghs: 200.0, units: 98.0, created_at: isoDaysAgo(14) },
      { meter_id: m3.id, amount_ghs: 73.63, units: 9.0, created_at: isoDaysAgo(19) },
      { meter_id: m1.id, amount_ghs: 180.0, units: 88.2, created_at: isoDaysAgo(32) },
      { meter_id: m2.id, amount_ghs: 60.0, units: 29.4, created_at: isoDaysAgo(38) },
      { meter_id: m3.id, amount_ghs: 68.17, units: 8.5, created_at: isoDaysAgo(49) },
      { meter_id: m1.id, amount_ghs: 220.0, units: 107.8, created_at: isoDaysAgo(64) },
    ];
    for (const p of samplePurchases) {
      db.purchases.create(p);
    }

    return guest;
  },

  transferWorkspace: (fromUserId, toUserId) => {
    const src = Number(fromUserId);
    const dst = Number(toUserId);
    if (src === dst) return;
    for (const m of state.meters) {
      if (m.user_id === src) m.user_id = dst;
    }
    const srcAlerts = state.alert_settings.find((a) => a.user_id === src);
    const dstAlerts = state.alert_settings.find((a) => a.user_id === dst);
    if (srcAlerts && dstAlerts) {
      dstAlerts.low_days = srcAlerts.low_days;
      dstAlerts.due_days = srcAlerts.due_days;
      dstAlerts.channel = srcAlerts.channel;
      dstAlerts.enabled = srcAlerts.enabled;
    }
    persist();
  },
};

module.exports = db;
