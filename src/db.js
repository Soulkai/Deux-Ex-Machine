const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const dbPath = process.env.DATABASE_PATH || './data/rpg.sqlite';
const absolutePath = path.resolve(process.cwd(), dbPath);
fs.mkdirSync(path.dirname(absolutePath), { recursive: true });

const db = new Database(absolutePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT,
      bot_active INTEGER NOT NULL DEFAULT 0,
      welcome_active INTEGER NOT NULL DEFAULT 0,
      welcome_message TEXT,
      area_id INTEGER,
      city_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      group_id TEXT UNIQUE,
      city_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS paths (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      origin_area_id INTEGER NOT NULL,
      dest_area_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Free',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(origin_area_id, dest_area_id)
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS races (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS subclasses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS cargos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      salary TEXT NOT NULL DEFAULT '0'
    );

    CREATE TABLE IF NOT EXISTS cities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      group_id TEXT UNIQUE,
      bank_gold TEXT NOT NULL DEFAULT '0',
      leader_player_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS city_cargo_salaries (
      city_id INTEGER NOT NULL,
      cargo_id INTEGER NOT NULL,
      salary TEXT NOT NULL DEFAULT '0',
      PRIMARY KEY(city_id, cargo_id)
    );

    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      whatsapp_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'Nenhum',
      cargo_id INTEGER,
      city_id INTEGER,
      class_id INTEGER,
      race_id INTEGER,
      subclass_id INTEGER,
      current_area_id INTEGER,
      current_group_id TEXT,
      gold TEXT NOT NULL DEFAULT '0',
      level INTEGER NOT NULL DEFAULT 1,
      xp TEXT NOT NULL DEFAULT '0',
      attributes_total TEXT NOT NULL DEFAULT '20000',
      attributes_available TEXT NOT NULL DEFAULT '20000',
      profile_photo_path TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS registration_sessions (
      whatsapp_id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      step TEXT NOT NULL,
      name TEXT,
      race_id INTEGER,
      class_id INTEGER,
      city_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      category TEXT,
      durability_current INTEGER,
      durability_max INTEGER,
      equipped INTEGER NOT NULL DEFAULT 0,
      UNIQUE(player_id, item_name, durability_current, durability_max, equipped)
    );

    CREATE TABLE IF NOT EXISTS shop_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      level_required INTEGER NOT NULL DEFAULT 1,
      category TEXT NOT NULL DEFAULT 'Outro',
      price TEXT NOT NULL DEFAULT '0',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS city_shop_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      price TEXT NOT NULL DEFAULT '0',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS city_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      price TEXT NOT NULL,
      purchased_by_player_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS spawns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      area_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      quantity_max INTEGER NOT NULL,
      quantity_current INTEGER NOT NULL,
      tool_required TEXT,
      drops_text TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(area_id, name)
    );

    CREATE TABLE IF NOT EXISTS player_busy (
      player_id INTEGER PRIMARY KEY,
      action TEXT NOT NULL,
      ends_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hunt_limits (
      player_id INTEGER NOT NULL,
      date_key TEXT NOT NULL,
      cycle_key TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(player_id, date_key, cycle_key)
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      from_type TEXT,
      from_id TEXT,
      to_type TEXT,
      to_id TEXT,
      amount TEXT NOT NULL DEFAULT '0',
      description TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS pib_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      amount TEXT NOT NULL DEFAULT '0',
      description TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  setMetaDefault('central_bank_name', process.env.CENTRAL_BANK_NAME || 'Banco do RPG D&C');
  setMetaDefault('central_bank_gold', process.env.CENTRAL_BANK_INITIAL_GOLD || '1000000000000000000');
  setMetaDefault('inflation_multiplier', '1.00');
  ensureCargo('Explorador', '0');
  ensureCargo('Líder de Cidade', '0');
}

function setMetaDefault(key, value) {
  db.prepare('INSERT OR IGNORE INTO meta(key, value) VALUES(?, ?)').run(key, String(value));
}

function getMeta(key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setMeta(key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

function ensureCargo(name, salary = '0') {
  const existing = db.prepare('SELECT * FROM cargos WHERE lower(name)=lower(?)').get(name);
  if (existing) return existing;
  db.prepare('INSERT INTO cargos(name, salary) VALUES(?, ?)').run(name, String(salary));
  return db.prepare('SELECT * FROM cargos WHERE lower(name)=lower(?)').get(name);
}

function addTransaction(type, fromType, fromId, toType, toId, amount, description = '') {
  db.prepare(`INSERT INTO transactions(type, from_type, from_id, to_type, to_id, amount, description)
    VALUES(?, ?, ?, ?, ?, ?, ?)`)
    .run(type, fromType || null, fromId || null, toType || null, toId || null, String(amount || '0'), description);
}

function addPib(type, amount, description = '') {
  db.prepare('INSERT INTO pib_logs(type, amount, description) VALUES(?, ?, ?)').run(type, String(amount || '0'), description);
}

module.exports = { db, initDb, getMeta, setMeta, ensureCargo, addTransaction, addPib };
