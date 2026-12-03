const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const file = process.env.DB_FILE || './data/kanea.db';
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meters(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK(type IN ('electricity','water')),
  name TEXT NOT NULL,
  meter_no TEXT,
  balance REAL NOT NULL DEFAULT 0,
  balance_at TEXT NOT NULL,
  daily_use REAL NOT NULL DEFAULT 6,
  monthly_use REAL NOT NULL DEFAULT 8,
  used_this_month REAL NOT NULL DEFAULT 0,
  due_day INTEGER NOT NULL DEFAULT 11,
  last_alert_at TEXT
);
CREATE TABLE IF NOT EXISTS purchases(
  id INTEGER PRIMARY KEY,
  meter_id INTEGER NOT NULL REFERENCES meters(id) ON DELETE CASCADE,
  amount_ghs REAL NOT NULL,
  units REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tariffs(
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('electricity','water')),
  band_from REAL NOT NULL,
  band_to REAL,
  rate_ghs REAL NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS alert_settings(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  low_days INTEGER NOT NULL DEFAULT 2,
  due_days INTEGER NOT NULL DEFAULT 3,
  channel TEXT NOT NULL DEFAULT 'sms',
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_meters_user ON meters(user_id);
CREATE INDEX IF NOT EXISTS idx_purchases_meter ON purchases(meter_id);
`);

// Example tariffs only. Replace them with the current PURC rates (PUT /api/tariffs).
if (!db.prepare('SELECT 1 FROM tariffs LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO tariffs(type,band_from,band_to,rate_ghs,note) VALUES(?,?,?,?,?)');
  ins.run('electricity', 0, null, 2.04, 'EXAMPLE rate per kWh');
  ins.run('water', 0, 5, 5.99, 'EXAMPLE rate per m3, first 5 m3');
  ins.run('water', 5, null, 10.92, 'EXAMPLE rate per m3, above 5 m3');
}

module.exports = db;
