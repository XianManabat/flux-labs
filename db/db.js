const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'database.sqlite'));

db.exec(`

    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        phone_number TEXT UNIQUE,
        email TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL

    )

    `);

db.prepare(`CREATE TABLE IF NOT EXISTS readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT,
  sensor TEXT,
  value REAL,
  unit TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
)`).run();

// Devices: created automatically when an ESP32 first reports in.
// owner_username stays NULL until a user claims the device.
db.prepare(`CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  owner_username TEXT,
  last_ip TEXT,
  last_seen TEXT,
  mode TEXT NOT NULL DEFAULT 'AUTO',
  mode_updated_at TEXT
)`).run();

// If an older devices table exists without the mode columns, add them (safe to run every start)
const deviceCols = db.prepare('PRAGMA table_info(devices)').all().map(c => c.name);
if (!deviceCols.includes('mode')) {
    db.prepare(`ALTER TABLE devices ADD COLUMN mode TEXT NOT NULL DEFAULT 'AUTO'`).run();
}
if (!deviceCols.includes('mode_updated_at')) {
    db.prepare('ALTER TABLE devices ADD COLUMN mode_updated_at TEXT').run();
}

// Speeds up the readings list as the 36-hour test data grows
db.prepare('CREATE INDEX IF NOT EXISTS idx_readings_device_time ON readings (device_id, created_at)').run();

module.exports = db;