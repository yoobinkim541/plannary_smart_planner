// Email/password accounts with server-side sessions.
// Passwords: scrypt with a per-user salt. Sessions: random cookie token, only its SHA-256 is stored.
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

async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function createSession(db, res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($hash, $userId, $expiresAt)', {
    hash: sha256(token), userId, expiresAt: expiresAt.toISOString(),
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', expires: expiresAt,
  });
}

function destroySession(db, req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) db.run('DELETE FROM sessions WHERE token_hash = $hash', { hash: sha256(token) });
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

function currentSessionHash(req) {
  const token = readCookie(req, SESSION_COOKIE);
  return token ? sha256(token) : null;
}

// Attaches req.user ({ user_id, email, display_name, ... }) or answers 401.
function requireUser(db) {
  return (req, res, next) => {
    const hash = currentSessionHash(req);
    const user = hash && db.get(
      `SELECT u.* FROM sessions s JOIN users u ON u.user_id = s.user_id
       WHERE s.token_hash = $hash AND s.expires_at > $now`,
      { hash, now: new Date().toISOString() });
    if (!user) return res.status(401).json({ error: '로그인이 필요합니다.' });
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
  hashPassword, verifyPassword, createSession, destroySession, currentSessionHash, requireUser, sameOriginJson,
};
