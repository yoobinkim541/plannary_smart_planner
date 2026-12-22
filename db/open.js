// Opens an existing Planary database file for the command-line tools in db/. The server creates and migrates the file.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_FILE = process.env.PLANARY_DB_PATH || path.join(__dirname, '..', 'data', 'planary.db');

function openDatabase(file = DEFAULT_FILE) {
  if (!fs.existsSync(file)) throw new Error(`${file} does not exist. Start the server or run \`npm run seed\` first.`);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000');
  const statements = new Map();
  const prepare = (sql) => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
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

// 20-char URL-safe ids, the shape the server makes.
const newId = () => crypto.randomBytes(15).toString('base64url');

module.exports = { DEFAULT_FILE, openDatabase, newId };
