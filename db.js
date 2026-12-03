const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(process.env.DB_FILE || path.join(__dirname, 'data', 'kanea.json'));

function initialTariffs() {
  return [
    { id: 1, user_id: null, type: 'electricity', band_from: 0, band_to: null, rate_ghs: 2.04, note: 'Residential prepaid rate per kWh' },
    { id: 2, user_id: null, type: 'water', band_from: 0, band_to: 5, rate_ghs: 5.99, note: 'Tier 1 (0–5 m³)' },
    { id: 3, user_id: null, type: 'water', band_from: 5, band_to: null, rate_ghs: 10.92, note: 'Tier 2 (above 5 m³)' },
  ];
}

function initialState() {
  return {
    seq: { users: 0, meters: 0, purchases: 0, readings: 0, tariffs: 3, notifications: 0 },
    users: [],
    meters: [],
    purchases: [],
    readings: [],
    tariffs: initialTariffs(),
    alert_settings: [],
    notifications: [],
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
        seq: Object.assign({ users: 0, meters: 0, purchases: 0, readings: 0, tariffs: 3, notifications: 0 }, parsed.seq || {}),
        users: Array.isArray(parsed.users) ? parsed.users : [],
        meters: Array.isArray(parsed.meters) ? parsed.meters : [],
        purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
        readings: Array.isArray(parsed.readings) ? parsed.readings : [],
        tariffs: Array.isArray(parsed.tariffs) && parsed.tariffs.length ? parsed.tariffs : initialTariffs(),
        alert_settings: Array.isArray(parsed.alert_settings) ? parsed.alert_settings : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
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

const db = {
  users: {
    findById: (id) => {
      const u = state.users.find((x) => x.id === Number(id));
      return u ? { ...u } : null;
    },
    findByPhone: (phone) => {
      if (!phone) return null;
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
        channel: is_guest ? 'app' : 'sms',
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
      const nowIso = data.balance_at || new Date().toISOString();
      const meter = {
        id,
        user_id: Number(data.user_id),
        type: data.type,
        name: data.name,
        meter_no: data.meter_no || null,
        balance: Number(data.balance ?? 0),
        balance_at: nowIso,
        daily_use: Number(data.daily_use ?? 1),
        monthly_use: Number(data.monthly_use ?? 1),
        used_this_month: Number(data.used_this_month ?? 0),
        due_day: Number(data.due_day ?? 1),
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
      state.readings = state.readings.filter((r) => r.meter_id !== mid);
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

  readings: {
    listByMeter: (meterId, limit = 50) =>
      state.readings
        .filter((r) => r.meter_id === Number(meterId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .slice(0, limit)
        .map((r) => ({ ...r })),
    create: ({ meter_id, value, note, created_at }) => {
      const id = ++state.seq.readings;
      const rec = {
        id,
        meter_id: Number(meter_id),
        value: Number(value),
        note: note ? String(note).slice(0, 120) : null,
        created_at: created_at || new Date().toISOString(),
      };
      state.readings.push(rec);
      persist();
      return { ...rec };
    },
  },

  purchases: {
    findOwned: (purchaseId, userId) => {
      const pid = Number(purchaseId);
      const p = state.purchases.find((x) => x.id === pid);
      if (!p) return null;
      const m = state.meters.find((x) => x.id === p.meter_id && x.user_id === Number(userId));
      return m ? { ...p } : null;
    },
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
    create: ({ meter_id, amount_ghs, units, note, created_at }) => {
      const id = ++state.seq.purchases;
      const purchase = {
        id,
        meter_id: Number(meter_id),
        amount_ghs: Number(amount_ghs),
        units: Number(units),
        note: note ? String(note).trim().slice(0, 100) : null,
        created_at: created_at || new Date().toISOString(),
      };
      state.purchases.push(purchase);
      persist();
      return { ...purchase };
    },
    update: (id, patch) => {
      const p = state.purchases.find((x) => x.id === Number(id));
      if (!p) return null;
      Object.assign(p, patch);
      persist();
      return { ...p };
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
    listByType: (type, userId = null) => {
      if (userId != null) {
        const custom = state.tariffs
          .filter((t) => t.user_id === Number(userId) && t.type === type)
          .sort((a, b) => a.band_from - b.band_from);
        if (custom.length > 0) {
          return custom.map((t) => ({ band_from: t.band_from, band_to: t.band_to, rate_ghs: t.rate_ghs, note: t.note, is_custom: true }));
        }
      }
      return state.tariffs
        .filter((t) => t.user_id == null && t.type === type)
        .sort((a, b) => a.band_from - b.band_from)
        .map((t) => ({ band_from: t.band_from, band_to: t.band_to, rate_ghs: t.rate_ghs, note: t.note, is_custom: false }));
    },
    replaceType: (type, list, userId = null) => {
      const uid = userId == null ? null : Number(userId);
      state.tariffs = state.tariffs.filter((t) => !(t.type === type && t.user_id === uid));
      for (const b of list) {
        state.tariffs.push({
          id: ++state.seq.tariffs,
          user_id: uid,
          type,
          band_from: Number(b.band_from),
          band_to: b.band_to == null ? null : Number(b.band_to),
          rate_ghs: Number(b.rate_ghs),
          note: b.note || null,
        });
      }
      persist();
    },
    resetUserTariffs: (userId) => {
      const uid = Number(userId);
      state.tariffs = state.tariffs.filter((t) => t.user_id !== uid);
      persist();
    },
  },

  alerts: {
    getByUser: (userId) => {
      const a = state.alert_settings.find((x) => x.user_id === Number(userId));
      return a
        ? { low_days: a.low_days, due_days: a.due_days, channel: a.channel, enabled: a.enabled }
        : { low_days: 3, due_days: 4, channel: 'app', enabled: 1 };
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

  notifications: {
    listByUser: (userId, limit = 25) =>
      state.notifications
        .filter((n) => n.user_id === Number(userId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .slice(0, limit)
        .map((n) => ({ ...n })),
    create: ({ user_id, channel, message, status = 'logged' }) => {
      const id = ++state.seq.notifications;
      const rec = {
        id,
        user_id: Number(user_id),
        channel,
        message,
        status,
        read: false,
        created_at: new Date().toISOString(),
      };
      state.notifications.push(rec);
      persist();
      return { ...rec };
    },
    markAllRead: (userId) => {
      const uid = Number(userId);
      for (const n of state.notifications) {
        if (n.user_id === uid) n.read = true;
      }
      persist();
    },
  },

  createGuestUser: () =>
    db.users.create({
      name: 'Guest Household',
      phone: null,
      password_hash: null,
      is_guest: true,
    }),

  transferWorkspace: (fromUserId, toUserId) => {
    const src = Number(fromUserId);
    const dst = Number(toUserId);
    if (src === dst) return;
    for (const m of state.meters) {
      if (m.user_id === src) m.user_id = dst;
    }
    for (const t of state.tariffs) {
      if (t.user_id === src) t.user_id = dst;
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
