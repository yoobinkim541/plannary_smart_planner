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

const logAppError = (report) => {
  const entry = { ts: new Date().toISOString(), source: 'app', ...report };
  console.error('[app]', JSON.stringify(entry));
  writeErrorLog(entry);
};

// options.logClientError replaces where app crash reports go (tests capture them).
function createApp(db, { logClientError = logAppError } = {}) {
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
  app.use('/api', createApi(db, { logClientError }));

  // Android App Links: lets the Play build open planary.ybkim.pe.kr links itself. Set ANDROID_APP_PACKAGE and the
  // SHA-256 fingerprints of the signing certificates (comma separated; Play App Signing shows the one to use).
  app.get('/.well-known/assetlinks.json', (req, res) => {
    const pkg = process.env.ANDROID_APP_PACKAGE;
    const fingerprints = (process.env.ANDROID_CERT_SHA256 || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!pkg || !fingerprints.length) return res.status(404).json({ error: 'Not found' });
    res.json([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
    }]);
  });

  // ── Static / SPA ──────────────────────────────────────────────────────────
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
  app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
  app.get(/^\/redesign\/?$/, (req, res) => res.redirect(301, '/'));

  // Never serve the database, server code, secrets or logs through the static mount.
  app.use((req, res, next) => {
    let pathname = req.path;
    try { pathname = decodeURIComponent(pathname); } catch (_) {}
    if (/(?:^|\/)(?:\.env(?:\.[^/]*)?|data|db|server|tests|logs|node_modules|mobile|\.github)(?:\/|$)|\.(?:db|db-wal|db-shm|sqlite)$/i.test(pathname)) {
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
    '/account/delete': 'account-delete.html',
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

// One file per UTC day (errors-YYYY-MM-DD.jsonl); files older than LOG_RETENTION_DAYS are deleted, as the privacy
// policy and the account-deletion page promise.
const LOG_RETENTION_DAYS = 90;

let logWriteFailed = false;
function writeErrorLog(entry) {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(LOG_DIR, `errors-${day}.jsonl`), JSON.stringify(entry) + '\n');
  } catch (err) {
    // Non-fatal for the request, but say so once: a silent failure here once dropped every log in production.
    if (!logWriteFailed) console.error(`[planary] cannot write error log in ${LOG_DIR}:`, err.message);
    logWriteFailed = true;
  }
}

function pruneErrorLogs(dir = LOG_DIR, now = Date.now()) {
  let removed = 0;
  if (!fs.existsSync(dir)) return removed;
  const cutoff = new Date(now - LOG_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
  for (const name of fs.readdirSync(dir)) {
    const match = /^errors-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
    // Also drops the single errors.jsonl that older versions appended to forever.
    if ((match && match[1] < cutoff) || name === 'errors.jsonl') {
      fs.rmSync(path.join(dir, name));
      removed += 1;
    }
  }
  return removed;
}

if (require.main === module) {
  const PORT = Number(process.env.API_PORT) || 3000;
  const HOST = process.env.API_HOST || '127.0.0.1';
  const dbPath = process.env.PLANARY_DB_PATH || path.join(__dirname, 'data', 'planary.db');
  const db = openDatabase(dbPath);
  const prune = () => {
    const removed = pruneGuests(db);
    if (removed) console.log(`[planary] removed ${removed} expired guest account(s)`);
    try { pruneErrorLogs(); } catch (err) { console.error('[planary] error log cleanup failed:', err.message); }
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

module.exports = { createApp, pruneErrorLogs };
