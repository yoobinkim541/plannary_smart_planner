// "Look around without signing in": every visitor who asks gets a private guest account filled with the example
// workspace. Guests are ordinary users whose email is in GUEST_DOMAIN; signing up from a guest session keeps the
// data, and guests that never sign up are deleted after GUEST_TTL_DAYS (ON DELETE CASCADE removes their rows).
const { newId } = require('./db');
const { insertSampleData } = require('./sample-data');

const GUEST_DOMAIN = 'guest.planary';
const GUEST_TTL_DAYS = 3;
const isGuestEmail = (email) => String(email).toLowerCase().endsWith(`@${GUEST_DOMAIN}`);

function createGuest(db) {
  return db.tx(() => {
    const userId = Number(db.run(
      `INSERT INTO users (email, password_hash, display_name, onboarding_completed)
       VALUES ($email, '!', '게스트', 1)`,
      { email: `guest-${newId().toLowerCase()}@${GUEST_DOMAIN}` }).lastInsertRowid);
    insertSampleData(db, userId, '게스트');
    return userId;
  });
}

function pruneGuests(db, now = Date.now()) {
  const cutoff = new Date(now - GUEST_TTL_DAYS * 86400000).toISOString();
  return db.run(`DELETE FROM users WHERE email LIKE $pattern AND created_at < $cutoff`,
    { pattern: `%@${GUEST_DOMAIN}`, cutoff }).changes;
}

// Caps on new guest accounts, per visitor and overall, so the button cannot be used to fill the disk.
function guestRateLimiter({ perKey = 20, total = 300, windowMs = 3600000 } = {}) {
  const hits = new Map();
  let all = [];
  return (key) => {
    const now = Date.now();
    const fresh = (t) => now - t < windowMs;
    all = all.filter(fresh);
    if (hits.size > 1000) for (const [k, list] of hits) if (!list.some(fresh)) hits.delete(k);
    const recent = (hits.get(key) || []).filter(fresh);
    if (recent.length >= perKey || all.length >= total) return false;
    recent.push(now);
    all.push(now);
    hits.set(key, recent);
    return true;
  };
}

module.exports = { GUEST_DOMAIN, GUEST_TTL_DAYS, isGuestEmail, createGuest, pruneGuests, guestRateLimiter };
