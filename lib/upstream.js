'use strict';

/**
 * Daftar upstream OpenCode (`opencode serve`) dengan fallback berurutan.
 * PRIMARY  = OPENCODE_BASE_URL        (mis. perangkat lokal / tunnel)
 * FALLBACK = OPENCODE_FALLBACK_URL    (mis. host cloud / Vercel-upstream)
 */

function getUpstreams() {
  const list = [];
  const primary = (process.env.OPENCODE_BASE_URL || '').trim().replace(/\/+$/, '');
  const fallback = (process.env.OPENCODE_FALLBACK_URL || '').trim().replace(/\/+$/, '');
  if (primary) list.push({ name: 'primary', baseUrl: primary });
  if (fallback && fallback !== primary) list.push({ name: 'fallback', baseUrl: fallback });
  return list;
}

function basicAuthHeader() {
  const user = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
  const pass = process.env.OPENCODE_SERVER_PASSWORD || '';
  if (!pass) return null;
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}

function timeoutMs() {
  const n = parseInt(process.env.UPSTREAM_TIMEOUT_MS || '280000', 10);
  return Number.isFinite(n) && n > 0 ? n : 280000;
}

async function fetchWithTimeout(url, options = {}, ms = timeoutMs()) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('upstream timeout')), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Teruskan request ke upstream pertama yang berhasil.
 * Fallback hanya untuk error jaringan/timeout/5xx — bukan 4xx (itu kesalahan client).
 * Mengembalikan { response, source, upstream } atau melempar error terakhir.
 */
async function forwardWithFallback({ method, path, query = '', body, headers = {} }) {
  const upstreams = getUpstreams();
  if (upstreams.length === 0) {
    const err = new Error('Tidak ada upstream OpenCode yang dikonfigurasi. Set OPENCODE_BASE_URL.');
    err.code = 'NO_UPSTREAM';
    throw err;
  }

  const auth = basicAuthHeader();
  let lastError = null;

  for (const upstream of upstreams) {
    const url = `${upstream.baseUrl}/${path.replace(/^\/+/, '')}${query ? `?${query}` : ''}`;
    const opts = { method, headers: { ...headers } };
    if (auth) opts.headers['Authorization'] = auth;
    if (body !== undefined && body !== null) opts.body = body;

    try {
      const response = await fetchWithTimeout(url, opts);
      // 5xx → coba upstream berikutnya
      if (response.status >= 500 && upstream !== upstreams[upstreams.length - 1]) {
        // Drain body agar koneksi tidak bocor
        try { await response.arrayBuffer(); } catch (_) {}
        lastError = new Error(`Upstream ${upstream.name} mengembalikan ${response.status}`);
        continue;
      }
      return { response, source: upstream.name, upstream };
    } catch (err) {
      lastError = err;
      // Lanjut ke upstream berikutnya
      continue;
    }
  }

  const err = lastError || new Error('Semua upstream tidak terjangkau.');
  err.code = 'ALL_UPSTREAMS_DOWN';
  throw err;
}

/**
 * Cek kesehatan satu upstream (best-effort, timeout pendek).
 * Mencoba endpoint info v2 lalu v1.
 */
async function checkUpstream(upstream) {
  const auth = basicAuthHeader();
  const headers = auth ? { Authorization: auth } : {};
  for (const p of ['api/info', 'global/health']) {
    try {
      const r = await fetchWithTimeout(`${upstream.baseUrl}/${p}`, { headers }, 5000);
      if (r.ok) {
        let version = null;
        try { const j = await r.json(); version = j.version || null; } catch (_) {}
        return { name: upstream.name, baseUrl: upstream.baseUrl, reachable: true, version };
      }
    } catch (_) { /* coba path berikutnya */ }
  }
  return { name: upstream.name, baseUrl: upstream.baseUrl, reachable: false, version: null };
}

module.exports = { getUpstreams, basicAuthHeader, timeoutMs, fetchWithTimeout, forwardWithFallback, checkUpstream };
