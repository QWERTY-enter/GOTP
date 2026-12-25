'use strict';

const { checkApiKey, unauthorized } = require('../lib/auth');
const { runChain } = require('../lib/chain');
const { getProvider } = require('../lib/providers');
const { streamProvider } = require('../lib/providers');
const ratelimit = require('../lib/ratelimit');

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') {
      if (!req.body) return resolve({});
      try { return resolve(JSON.parse(req.body)); } catch (e) { return reject(e); }
    }
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/** Terima `prompt` (string) atau `messages` (array) → selalu jadi messages. */
function normalizeMessages(body) {
  const system = typeof body.system === 'string' && body.system.trim() ? body.system.trim() : null;
  let messages;

  if (Array.isArray(body.messages) && body.messages.length) {
    messages = body.messages
      .filter(m => m && typeof m.content === 'string')
      .map(m => ({
        role: ['system', 'assistant', 'user'].includes(m.role) ? m.role : 'user',
        content: m.content,
      }));
  } else if (typeof body.prompt === 'string' && body.prompt.trim()) {
    messages = [{ role: 'user', content: body.prompt.trim() }];
  } else {
    return { error: 'Field "prompt" (string) atau "messages" (array) wajib diisi.' };
  }

  if (messages.length === 0) return { error: 'Semua pesan kosong.' };
  if (system && !messages.some(m => m.role === 'system')) {
    messages.unshift({ role: 'system', content: system });
  }
  return { messages };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'method_not_allowed', message: 'Gunakan POST.' }));
  }

  // Auth: opsional. Kalau API_KEY tidak diisi, endpoint terbuka (tanpa key).
  const auth = checkApiKey(req);
  if (!auth.ok) return unauthorized(res);

  // Rem darurat untuk endpoint publik
  if (auth.devMode) {
    const rl = ratelimit.hit(ratelimit.clientKey(req), ratelimit.limitPerMinute(), 60_000);
    if (!rl.allowed) {
      res.statusCode = 429;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.end(JSON.stringify({
        error: 'rate_limited',
        message: `Terlalu banyak request. Coba lagi dalam ${rl.retryAfterSec} detik.`,
      }));
    }
  }

  let body;
  try {
    body = await readBody(req);
  } catch (_) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'bad_request', message: 'Body harus JSON valid.' }));
  }

  const norm = normalizeMessages(body);
  if (norm.error) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'bad_request', message: norm.error }));
  }

  const options = {
    messages: norm.messages,
    model: body.model || undefined,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens
      : (typeof body.max_tokens === 'number' ? body.max_tokens : undefined),
    providerId: body.provider || 'auto',
  };

  // ── Streaming ───────────────────────────────────────────────────────────
  if (body.stream === true) {
    return handleStream(req, res, options);
  }

  // ── Non-streaming ───────────────────────────────────────────────────────
  try {
    const result = await runChain(options);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Provider', result.provider);
    res.statusCode = 200;
    res.end(JSON.stringify({
      text: result.text,
      provider: result.provider,
      model: result.model,
      noKey: result.noKey,
      attempts: result.attempts,
      ...(result.sessionId ? { sessionId: result.sessionId } : {}),
    }));
  } catch (err) {
    res.setHeader('Content-Type', 'application/json');
    if (err.code === 'NO_PROVIDER') {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: 'no_provider', message: err.message }));
    }
    res.statusCode = 502;
    res.end(JSON.stringify({
      error: 'all_providers_failed',
      message: err.message,
      attempts: err.attempts || [],
    }));
  }
};

/**
 * Streaming SSE milik gateway sendiri:
 *   data: {"delta":"Halo"}
 *   data: {"done":true,"provider":"pollinations"}
 */
async function handleStream(req, res, options) {
  const { resolveChain } = require('../lib/chain');
  const chain = resolveChain(options.providerId).filter(p => !p.special);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  for (const provider of chain) {
    const controller = new AbortController();
    const onClose = () => controller.abort();
    req.on('close', onClose);

    let emitted = false;
    let text = '';
    try {
      for await (const piece of streamProvider(provider, { ...options, signal: controller.signal })) {
        emitted = true;
        text += piece;
        send({ delta: piece });
      }
      req.off('close', onClose);
      if (emitted) {
        send({ done: true, provider: provider.id, model: provider.model, text });
        return res.end();
      }
      // Stream selesai tanpa isi → coba provider berikutnya
      continue;
    } catch (err) {
      req.off('close', onClose);
      if (emitted) {
        // Sudah terkirim sebagian; jangan ganti provider di tengah jalan
        send({ done: true, provider: provider.id, error: String(err.message || err), text });
        return res.end();
      }
      continue; // belum ada yang terkirim → fallback
    }
  }

  // Semua provider streaming gagal → coba non-streaming sebagai upaya terakhir
  try {
    const result = await runChain(options);
    send({ delta: result.text });
    send({ done: true, provider: result.provider, model: result.model, text: result.text, fallback: 'non-stream' });
    res.end();
  } catch (err) {
    send({ done: true, error: String(err.message || err), attempts: err.attempts || [] });
    res.end();
  }
}
