'use strict';

/**
 * Server lokal (tanpa Vercel) — menjalankan handler yang sama dengan
 * api/*.js agar bisa dites / dipakai langsung dari perangkat.
 *
 * Jalankan:  node server.js        (PORT default 3000)
 * Endpoint:
 *   GET  /api/health
 *   POST /api/chat
 *   ANY  /api/opencode/*   (proxy transparan)
 */

const http = require('http');
const health = require('./api/health');
const chat = require('./api/chat');
const models = require('./api/models');
const proxy = require('./api/proxy');

function parseBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      try { resolve(JSON.parse(raw)); } catch (_) { resolve(raw); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // Kumpulkan query ke req.query ala Vercel
  req.query = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (req.query[k] === undefined) req.query[k] = v;
    else if (Array.isArray(req.query[k])) req.query[k].push(v);
    else req.query[k] = [req.query[k], v];
  }

  // Parse JSON body untuk POST/PATCH
  if (['POST', 'PATCH', 'PUT'].includes(req.method)) {
    req.body = await parseBody(req);
  }

  try {
    if (pathname === '/api/health') return await health(req, res);
    if (pathname === '/api/models') return await models(req, res);
    if (pathname === '/api/chat') return await chat(req, res);
    if (pathname.startsWith('/api/opencode/')) {
      req.query.path = pathname.slice('/api/opencode/'.length);
      return await proxy(req, res);
    }
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      error: 'not_found',
      endpoints: ['GET /api/health', 'GET /api/models', 'POST /api/chat', 'ANY /api/opencode/*'],
    }));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'internal', message: err.message }));
  }
});

const PORT = parseInt(process.env.PORT || '3000', 10);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`opencode-gateway listening on http://0.0.0.0:${PORT}`);
  console.log(`  GET  /api/health`);
  console.log(`  GET  /api/models`);
  console.log(`  POST /api/chat`);
  console.log(`  ANY  /api/opencode/*`);
  console.log(`  auth : ${(process.env.API_KEY || '').trim() ? 'API_KEY wajib' : 'terbuka (tanpa key)'}`);
});
