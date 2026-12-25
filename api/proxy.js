'use strict';

const { checkApiKey, unauthorized } = require('../lib/auth');
const { forwardWithFallback } = require('../lib/upstream');

/**
 * Transparent proxy ke `opencode serve`.
 * Rewrite di vercel.json: /api/opencode/:path* → /api/proxy?path=:path*
 * Contoh: GET /api/opencode/api/info  →  GET <upstream>/api/info
 */
module.exports = async (req, res) => {
  const auth = checkApiKey(req);
  if (!auth.ok) return unauthorized(res);

  const rawPath = (req.query && req.query.path) || '';
  const path = Array.isArray(rawPath) ? rawPath.join('/') : String(rawPath);
  if (!path) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'bad_request', message: 'Path kosong. Contoh: /api/opencode/api/info' }));
  }

  // Query string asli (selain ?path=)
  const qs = new URLSearchParams();
  if (req.query) {
    for (const [k, v] of Object.entries(req.query)) {
      if (k === 'path') continue;
      if (Array.isArray(v)) v.forEach(x => qs.append(k, x));
      else if (v !== undefined) qs.append(k, String(v));
    }
  }
  const query = qs.toString();

  // Body: teruskan mentah bila ada
  let body = null;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    if (req.body !== undefined && req.body !== null) {
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    } else {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      if (buf.length) body = buf;
    }
  }

  const forwardHeaders = {};
  if (req.headers['content-type']) forwardHeaders['Content-Type'] = req.headers['content-type'];
  if (req.headers['accept']) forwardHeaders['Accept'] = req.headers['accept'];

  try {
    const { response, source } = await forwardWithFallback({ method, path, query, body, headers: forwardHeaders });

    res.statusCode = response.status;
    res.setHeader('X-Opencode-Source', source);
    // Teruskan header penting (termasuk SSE)
    for (const h of ['content-type', 'cache-control', 'x-accel-buffering']) {
      const v = response.headers.get(h);
      if (v) res.setHeader(h, v);
    }

    // Stream body (mendukung SSE /event)
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      };
      await pump();
    } else {
      const buf = Buffer.from(await response.arrayBuffer());
      res.end(buf);
    }
  } catch (err) {
    if (err.code === 'NO_UPSTREAM') {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'no_upstream', message: err.message }));
    }
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'upstream_error', message: err.message }));
  }
};
