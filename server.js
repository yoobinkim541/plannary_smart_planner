#!/usr/bin/env node
// Planary server: static SPA + REST API backed by a single SQLite file.
//   PLANARY_DB_PATH  database file (default ./data/planary.db)
//   API_HOST / API_PORT  listen address (default 127.0.0.1:3000)
//   TRUST_PROXY=1  behind a TLS-terminating proxy (marks session cookies Secure)

(function loadEnv() {
  const fs = require('fs');
  const path = require('path');
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    if (eq < 0) return;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  });
})();

const express = require('express');
const path = require('path');
const fs = require('fs');
const { openDatabase } = require('./server/db');
const { createApi } = require('./server/api');
const { pruneGuests } = require('./server/guest');

const LOG_DIR = process.env.ERROR_LOG_DIR || path.join(__dirname, 'logs');

function createApp(db) {
  const app = express();
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', true);

  app.use((req, res, next) => {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ── API ───────────────────────────────────────────────────────────────────
  app.use('/api', createApi(db));

  // ── Static / SPA ──────────────────────────────────────────────────────────
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
  app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
  app.get(/^\/redesign\/?$/, (req, res) => res.redirect(301, '/'));

  // Never serve the database, server code, secrets or logs through the static mount.
  app.use((req, res, next) => {
    let pathname = req.path;
    try { pathname = decodeURIComponent(pathname); } catch (_) {}
    if (/(?:^|\/)(?:\.env(?:\.[^/]*)?|data|db|server|tests|logs|node_modules)(?:\/|$)|\.(?:db|db-wal|db-shm|sqlite)$/i.test(pathname)) {
      return res.status(404).end();
    }
    next();
  });

  app.use('/redesign', express.static(path.join(__dirname, 'redesign'), { index: false }));
  app.get('/redesign/*', (req, res) => res.redirect(301, '/'));

  // Short URLs for the marketing/auth pages under site/pages/.
  const SITE_PAGES = {
    '/login': 'login.html', '/login.html': 'login.html',
    '/signup': 'signup.html', '/signup.html': 'signup.html',
    '/landing': 'landing.html', '/landing.html': 'landing.html',
    '/terms': 'terms.html', '/terms.html': 'terms.html',
    '/privacy': 'privacy.html', '/privacy.html': 'privacy.html',
    // these pages load their CSS by relative path, so serve it at the root too
    '/landing.css': 'landing.css', '/auth.css': 'auth.css',
  };
  for (const [route, file] of Object.entries(SITE_PAGES)) {
    app.get(route, (req, res) => res.sendFile(path.join(__dirname, 'site', 'pages', file)));
  }

  app.use(express.static(path.join(__dirname), {
    index: false,
    dotfiles: 'deny',
    extensions: ['html'],
  }));

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // ── Error pipeline ────────────────────────────────────────────────────────
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const entry = {
      ts: new Date().toISOString(),
      method: req.method,
      path: req.path,
      status: err.statusCode || err.status || 500,
      error: err.message,
      stack: err.stack,
    };
    console.error('[server]', JSON.stringify(entry));
    writeErrorLog(entry);
    res.status(entry.status).json({ error: entry.status >= 500 ? 'Internal server error' : err.message });
  });

  return app;
}

function writeErrorLog(entry) {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, 'errors.jsonl'), JSON.stringify(entry) + '\n');
  } catch (_) { /* non-fatal */ }
}

if (require.main === module) {
  const PORT = Number(process.env.API_PORT) || 3000;
  const HOST = process.env.API_HOST || '127.0.0.1';
  const dbPath = process.env.PLANARY_DB_PATH || path.join(__dirname, 'data', 'planary.db');
  const db = openDatabase(dbPath);
  const prune = () => {
    const removed = pruneGuests(db);
    if (removed) console.log(`[planary] removed ${removed} expired guest account(s)`);
  };
  prune();
  setInterval(prune, 3600000).unref();
  const server = createApp(db).listen(PORT, HOST, () => {
    console.log(`[planary] listening on ${HOST}:${PORT}, db ${dbPath}`);
  });
  const shutdown = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createApp };
