// Email/password accounts with server-side sessions.
// Passwords: scrypt with a per-user salt. Sessions: random cookie token, only its SHA-256 is stored.
// Accounts moved over from Firebase Auth keep Firebase's modified-scrypt hash ('firebase$<salt>$<hash>') until
// their first successful login, when the API rehashes them; FIREBASE_HASH_CONFIG holds the project's hash parameters.
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LEN = 64;
const SESSION_COOKIE = 'planary_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Firebase's scheme: derive a key with scrypt(password, salt || separator), then AES-256-CTR-encrypt the
// project's signer key with it (zero IV); the ciphertext is the stored hash. https://github.com/firebase/scrypt
async function verifyFirebasePassword(password, saltB64, hashB64) {
  const config = process.env.FIREBASE_HASH_CONFIG ? JSON.parse(process.env.FIREBASE_HASH_CONFIG) : null;
  if (!config) return false;
  const salt = Buffer.concat([Buffer.from(saltB64, 'base64'), Buffer.from(config.saltSeparator, 'base64')]);
  const N = 2 ** config.memoryCost;
  const derived = await scrypt(password, salt, 64, { N, r: config.rounds, p: 1, maxmem: 256 * N * config.rounds });
  const cipher = crypto.createCipheriv('aes-256-ctr', derived.subarray(0, 32), Buffer.alloc(16));
  const actual = Buffer.concat([cipher.update(Buffer.from(config.signerKey, 'base64')), cipher.final()]);
  const expected = Buffer.from(hashB64, 'base64');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// '!' (Google-only account) never matches.
async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored).split('$');
  if (!saltB64 || !hashB64) return false;
  if (scheme === 'firebase') return verifyFirebasePassword(password, saltB64, hashB64);
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const needsRehash = (stored) => String(stored).startsWith('firebase$');

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

// Native apps cannot rely on a browser cookie jar: they send this header on sign-in, get the session token in the
// response body, keep it in the OS keystore and present it as `Authorization: Bearer <token>`. Browsers never get the
// token in a body, so script on a page cannot read it.
const isNativeClient = (req) => req.get('x-planary-client') === 'android';

// Bearer sessions slide: a request in the last half of the lifetime pushes expiry out again, so an app in regular
// use is not signed out every 30 days.
const SLIDE_AFTER_MS = SESSION_TTL_MS / 2;

function bearerToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(header);
  return match ? match[1] : null;
}

// Returns the raw token for native clients (the caller puts it in the response body), undefined for browsers.
function createSession(db, res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($hash, $userId, $expiresAt)', {
    hash: sha256(token), userId, expiresAt: expiresAt.toISOString(),
  });
  if (isNativeClient(req)) return token;
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', expires: expiresAt,
  });
  return undefined;
}

function currentSessionHash(req) {
  const token = bearerToken(req) || readCookie(req, SESSION_COOKIE);
  return token ? sha256(token) : null;
}

function destroySession(db, req, res) {
  const hash = currentSessionHash(req);
  if (hash) db.run('DELETE FROM sessions WHERE token_hash = $hash', { hash });
  if (!bearerToken(req)) res.clearCookie(SESSION_COOKIE, { path: '/' });
}

// The signed-in user for this request ({ user_id, email, display_name, ... }) or null.
function sessionUser(db, req) {
  const hash = currentSessionHash(req);
  return (hash && db.get(
    `SELECT u.*, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.user_id = s.user_id
     WHERE s.token_hash = $hash AND s.expires_at > $now`,
    { hash, now: new Date().toISOString() })) || null;
}

// Attaches req.user or answers 401.
function requireUser(db) {
  return (req, res, next) => {
    const user = sessionUser(db, req);
    if (!user) return res.status(401).json({ error: '로그인이 필요합니다.' });
    if (bearerToken(req) && Date.parse(user.session_expires_at) - Date.now() < SLIDE_AFTER_MS) {
      db.run('UPDATE sessions SET expires_at = $expiresAt WHERE token_hash = $hash', {
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(), hash: currentSessionHash(req),
      });
    }
    req.user = user;
    next();
  };
}

// Cross-site request guard for cookie auth: state-changing requests must be same-origin JSON.
function sameOriginJson(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = null;
    try { host = new URL(origin).host; } catch (_) {}
    if (host !== req.headers.host) return res.status(403).json({ error: '허용되지 않은 출처입니다.' });
  }
  if (req.headers['content-type'] && !req.is('application/json')) {
    return res.status(415).json({ error: 'application/json 요청만 받습니다.' });
  }
  next();
}

module.exports = {
  hashPassword, verifyPassword, needsRehash, createSession, destroySession, currentSessionHash, sessionUser, requireUser,
  sameOriginJson, isNativeClient, SESSION_TTL_MS,
};
