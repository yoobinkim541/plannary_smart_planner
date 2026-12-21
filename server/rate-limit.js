// In-memory sliding-window counters. One process serves the app, so memory is the whole picture.
//   const allow = createRateLimiter({ perKey: 10, windowMs: 900000 });
//   if (!allow(key)) → refuse.   allow.peek(key) checks without counting.
function createRateLimiter({ perKey, total = Infinity, windowMs }) {
  const hits = new Map();
  let all = [];
  const fresh = (now) => (t) => now - t < windowMs;
  const recentFor = (key, now) => (hits.get(key) || []).filter(fresh(now));

  const allow = (key) => {
    const now = Date.now();
    all = all.filter(fresh(now));
    if (hits.size > 1000) for (const [k, list] of hits) if (!list.some(fresh(now))) hits.delete(k);
    const recent = recentFor(key, now);
    if (recent.length >= perKey || all.length >= total) return false;
    recent.push(now);
    all.push(now);
    hits.set(key, recent);
    return true;
  };
  allow.peek = (key) => recentFor(key, Date.now()).length < perKey;
  allow.reset = (key) => hits.delete(key);
  return allow;
}

// Address of the visitor. Behind Cloudflare every request comes from cloudflared, so prefer the address it reports.
// Trusting CF-Connecting-IP (and X-Forwarded-For via trust proxy) is safe only because the app listens on 127.0.0.1
// and is reachable solely through the Cloudflare Tunnel, which overwrites the header; exposing the port directly
// would let clients pick their own address and dodge the login lockout.
const clientAddress = (req) => req.get('cf-connecting-ip') || req.ip;

module.exports = { createRateLimiter, clientAddress };
