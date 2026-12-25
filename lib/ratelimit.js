'use strict';

/**
 * Rate limit in-memory (best-effort).
 *
 * PENTING: di Vercel setiap instance function punya memori sendiri, jadi limit
 * ini TIDAK ketat — hanya rem darurat supaya endpoint publik tanpa API_KEY
 * tidak langsung dihabiskan orang lain. Untuk limit keras, pakai API_KEY
 * atau pasang penyimpanan bersama (Redis/Upstash).
 */

const buckets = new Map();

function now() { return Date.now(); }

/**
 * @param {string} key  biasanya IP + nama route
 * @param {number} limit jumlah request maksimum per window
 * @param {number} windowMs panjang window
 * @returns {{allowed:boolean, remaining:number, retryAfterSec:number}}
 */
function hit(key, limit, windowMs) {
  if (!limit || limit <= 0) return { allowed: true, remaining: -1, retryAfterSec: 0 };

  const t = now();
  let bucket = buckets.get(key);
  if (!bucket || t - bucket.start >= windowMs) {
    bucket = { start: t, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;

  // Bersihkan bucket lama sesekali agar memori tidak tumbuh
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) {
      if (t - b.start >= windowMs) buckets.delete(k);
    }
  }

  const remaining = Math.max(0, limit - bucket.count);
  if (bucket.count > limit) {
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((bucket.start + windowMs - t) / 1000) };
  }
  return { allowed: true, remaining, retryAfterSec: 0 };
}

function clientKey(req) {
  const fwd = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function limitPerMinute() {
  const n = parseInt(process.env.RATE_LIMIT_PER_MINUTE || '20', 10);
  return Number.isFinite(n) ? n : 20;
}

module.exports = { hit, clientKey, limitPerMinute };
