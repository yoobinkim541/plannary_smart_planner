// SQLite access layer. One synchronous connection per process (node:sqlite),
// so statements never interleave; tx() still groups multi-statement writes atomically.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_PATH = path.join(__dirname, '..', 'db', 'schema.sql');
// db/schema.sql creates version 1; each later version is one file in db/migrations, applied in order.
const MIGRATIONS = { 2: '002_google_sign_in.sql' };
const SCHEMA_VERSION = Math.max(1, ...Object.keys(MIGRATIONS).map(Number));

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  let { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version > SCHEMA_VERSION) {
    throw new Error(`Database schema version ${version} is newer than this server (${SCHEMA_VERSION})`);
  }
  while (version < SCHEMA_VERSION) {
    const next = version + 1;
    const sql = next === 1
      ? fs.readFileSync(SCHEMA_PATH, 'utf8')
      : fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', MIGRATIONS[next]), 'utf8');
    db.exec('BEGIN');
    db.exec(sql);
    db.exec(`PRAGMA user_version = ${next}`);
    db.exec('COMMIT');
    version = next;
  }

  const statements = new Map();
  const prepare = (sql) => {
    let stmt = statements.get(sql);
    if (!stmt) {
      stmt = db.prepare(sql);
      statements.set(sql, stmt);
    }
    return stmt;
  };

  return {
    raw: db,
    run: (sql, params = {}) => prepare(sql).run(params),
    get: (sql, params = {}) => prepare(sql).get(params),
    all: (sql, params = {}) => prepare(sql).all(params),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close: () => db.close(),
  };
}

// 20-char URL-safe ids, the same shape as the Firestore ids the UI already handles.
const newId = () => crypto.randomBytes(15).toString('base64url');
const isClientId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const nowIso = () => new Date().toISOString();

// SQLITE_CONSTRAINT and its extended codes (FK 787, CHECK 275, UNIQUE 2067, trigger RAISE 1811).
const isConstraintError = (err) => err && err.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === 19;

module.exports = { openDatabase, newId, isClientId, nowIso, isConstraintError };
