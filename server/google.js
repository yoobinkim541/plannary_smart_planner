// "Sign in with Google": the browser gets an ID token from Google Identity Services and posts it here.
// The token is an RS256 JWT; we check its signature against Google's published keys, then iss/aud/exp.
const crypto = require('node:crypto');

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

let cache = { keys: null, expires: 0 };
async function googleKeys() {
  if (cache.keys && Date.now() < cache.expires) return cache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new Error(`Google certs: HTTP ${res.status}`);
  const maxAge = Number((/max-age=(\d+)/.exec(res.headers.get('cache-control') || '') || [])[1]) || 3600;
  cache = { keys: (await res.json()).keys, expires: Date.now() + maxAge * 1000 };
  return cache.keys;
}

const b64json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

// Returns the token payload ({ sub, email, email_verified, name, picture, ... }) or throws.
async function verifyGoogleIdToken(token, clientId, getKeys = googleKeys) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const header = b64json(parts[0]);
  const payload = b64json(parts[1]);
  if (header.alg !== 'RS256') throw new Error('unexpected algorithm');
  const jwk = (await getKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown signing key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`),
    crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('bad signature');
  if (!ISSUERS.has(payload.iss)) throw new Error('wrong issuer');
  if (payload.aud !== clientId) throw new Error('wrong audience');
  if (!(payload.exp * 1000 > Date.now())) throw new Error('expired');
  if (payload.email_verified !== true) throw new Error('email not verified');
  return payload;
}

module.exports = { verifyGoogleIdToken };
