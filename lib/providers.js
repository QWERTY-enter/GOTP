'use strict';

/**
 * Katalog provider LLM yang TIDAK butuh API key (atau hanya string dummy).
 * Semua memakai format OpenAI Chat Completions, kecuali pollinations yang
 * punya jalur GET teks sebagai cadangan.
 *
 * Ditambah dua provider opsional yang butuh kredensial:
 *   - openai   : OpenAI-compatible milikmu sendiri (OPENAI_BASE_URL/OPENAI_API_KEY)
 *   - opencode : `opencode serve` (OPENCODE_BASE_URL) — lihat lib/upstream.js
 *
 * URL tiap provider bisa dioverride lewat env PROVIDER_<ID>_URL (dipakai test).
 */

const CATALOG = {
  pollinations: {
    id: 'pollinations',
    label: 'Pollinations Classic',
    auth: 'none',
    noKey: true,
    model: 'openai-fast',
    allowModelOverride: false,
    supportsStream: true,
    endpoints: ['https://text.pollinations.ai/openai'],
    textFallbackUrl: 'https://text.pollinations.ai',
    limits: '±1 request / 45 detik per IP, 100 balasan/hari, input 16k char, output 1.5k token',
    note: 'Anonim. Hasil di-cache per URL — jangan kirim teks pribadi lewat jalur GET.',
    docs: 'https://github.com/pollinations/pollinations/blob/master/APIDOCS.md',
  },
  llm7: {
    id: 'llm7',
    label: 'LLM7',
    auth: 'dummy',
    noKey: true,
    model: 'gpt-4.1-nano-2025-04-14',
    allowModelOverride: true,
    supportsStream: true,
    endpoints: ['https://api.llm7.io/v1/chat/completions'],
    limits: '30 request/menit per IP pada mode anonim',
    note: 'Mode anonim memakai string literal "unused" sebagai key — bukan API key sungguhan.',
    docs: 'https://api.llm7.io/v1/models',
  },
  apisfreellm: {
    id: 'apisfreellm',
    label: 'APIsFreeLLM',
    auth: 'none',
    noKey: true,
    model: 'free-ai',
    allowModelOverride: false,
    supportsStream: true,
    endpoints: ['https://api.apisfreellm.com/v1/chat/completions'],
    limits: '10.000 request atau 10 juta token per hari per alamat IP',
    note: 'Tanpa key, tanpa signup. Model open-weight ~35B.',
    docs: 'https://apisfreellm.com/',
  },
  jarvisclaw: {
    id: 'jarvisclaw',
    label: 'JarvisClaw',
    auth: 'none',
    noKey: true,
    model: 'auto/free',
    allowModelOverride: false,
    supportsStream: true,
    endpoints: ['https://api.jarvisclaw.ai/v1/chat/completions'],
    limits: 'Rate limit per IP (tidak dipublikasikan)',
    note: 'JANGAN kirim header Authorization — key placeholder akan ditolak 401.',
    docs: 'https://jarvisclaw.ai/en/free-llm-api',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI-compatible (butuh key)',
    auth: 'env-key',
    noKey: false,
    model: 'gpt-4o-mini',
    allowModelOverride: true,
    supportsStream: true,
    endpoints: [], // dari env
    limits: 'tergantung penyedia',
    note: 'Aktif hanya jika OPENAI_BASE_URL dan OPENAI_API_KEY diisi.',
    docs: '',
  },
};

function timeoutMs() {
  const n = parseInt(process.env.PROVIDER_TIMEOUT_MS || '60000', 10);
  return Number.isFinite(n) && n > 0 ? n : 60000;
}

/** Ambil definisi provider dengan env override yang sudah diterapkan. */
function getProvider(id) {
  const base = CATALOG[id];
  if (!base) return null;

  const p = { ...base };

  // Override URL untuk testing / mirror sendiri
  const override = process.env[`PROVIDER_${id.toUpperCase()}_URL`];
  if (override) p.endpoints = override.split(',').map(s => s.trim()).filter(Boolean);

  // Memungkinkan menonaktifkan/mengganti jalur cadangan GET (dipakai test).
  const textOverride = process.env[`PROVIDER_${id.toUpperCase()}_TEXTFALLBACK_URL`];
  if (textOverride !== undefined) p.textFallbackUrl = textOverride.trim() || null;

  if (id === 'openai') {
    const baseUrl = (process.env.OPENAI_BASE_URL || '').trim().replace(/\/+$/, '');
    p.endpoints = baseUrl ? [`${baseUrl}/chat/completions`] : [];
    p.model = process.env.OPENAI_MODEL || p.model;
  }
  if (process.env[`PROVIDER_${id.toUpperCase()}_MODEL`]) {
    p.model = process.env[`PROVIDER_${id.toUpperCase()}_MODEL`];
  }
  return p;
}

/** Urutan rantai provider default. */
function defaultChain() {
  const raw = (process.env.PROVIDER_CHAIN || '').trim();
  if (raw) return raw.split(',').map(s => s.trim()).filter(Boolean);

  const chain = ['pollinations', 'llm7', 'apisfreellm', 'jarvisclaw'];
  if (process.env.OPENAI_BASE_URL && process.env.OPENAI_API_KEY) chain.unshift('openai');
  if (process.env.OPENCODE_BASE_URL) chain.push('opencode');
  return chain;
}

function authHeaders(provider) {
  if (provider.auth === 'dummy') return { Authorization: 'Bearer unused' };
  if (provider.auth === 'env-key') {
    const key = process.env.OPENAI_API_KEY;
    return key ? { Authorization: `Bearer ${key}` } : null;
  }
  return {}; // 'none' → tanpa header Authorization sama sekali
}

function fetchWithTimeout(url, options = {}, ms = timeoutMs()) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), ms);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

/** Ubah balasan OpenAI Chat Completions → teks. */
function extractContent(json) {
  if (!json) return '';
  const choice = json.choices && json.choices[0];
  if (choice) {
    if (choice.message && typeof choice.message.content === 'string') return choice.message.content;
    if (typeof choice.text === 'string') return choice.text;
  }
  if (typeof json.text === 'string') return json.text;
  if (typeof json.response === 'string') return json.response;
  return '';
}

/**
 * Panggil satu provider tanpa streaming.
 * @returns {{text:string, model:string, provider:string, raw:object}}
 */
async function chatProvider(provider, { messages, model, temperature, maxTokens }) {
  const headers = authHeaders(provider);
  if (headers === null) {
    const err = new Error(`Provider ${provider.id} butuh OPENAI_API_KEY`);
    err.status = 0;
    err.skip = true;
    throw err;
  }

  const usedModel = provider.allowModelOverride && model ? model : provider.model;
  const body = {
    model: usedModel,
    messages,
    stream: false,
  };
  if (typeof temperature === 'number') body.temperature = temperature;
  if (typeof maxTokens === 'number') body.max_tokens = maxTokens;

  if (!provider.endpoints || provider.endpoints.length === 0) {
    const err = new Error(`Provider ${provider.id} belum punya endpoint`);
    err.skip = true;
    throw err;
  }

  let lastErr = null;
  for (const endpoint of provider.endpoints) {
    try {
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      const text = await res.text();

      if (!res.ok) {
        const err = new Error(`${provider.id} → HTTP ${res.status}: ${text.slice(0, 200)}`);
        err.status = res.status;
        err.retryAfter = res.headers.get('retry-after');
        // 404 = endpoint alternatif mungkin ada; selain itu error definitif.
        if (res.status === 404) { lastErr = err; continue; }
        throw err;
      }

      let json = null;
      try { json = JSON.parse(text); } catch (_) {
        // Sebagian provider mengembalikan teks polos
        if (text.trim()) return { text: text.trim(), model: usedModel, provider: provider.id, raw: null };
      }
      const content = extractContent(json);
      if (!content) {
        const err = new Error(`${provider.id} membalas tanpa teks`);
        err.status = 502;
        throw err;
      }
      return { text: content, model: usedModel, provider: provider.id, raw: json };
    } catch (e) {
      lastErr = e;
      // Error berstatus (400/401/402/429/5xx) = keputusan final provider.
      // Jangan coba jalur cadangan, biarkan rantai yang memutuskan fallback.
      if (typeof e.status === 'number' && e.status !== 404) throw e;
    }
  }

  // Jalur cadangan pollinations: GET teks polos (terbukti jalan tanpa key).
  // Hanya dipakai kalau semua endpoint gagal karena masalah jaringan/timeout.
  if (provider.textFallbackUrl) {
    const prompt = messages.filter(m => m.role !== 'system').map(m => m.content).join('\n\n');
    const system = (messages.find(m => m.role === 'system') || {}).content;
    const qs = new URLSearchParams({ model: provider.model });
    if (system) qs.set('system', system);
    const url = `${provider.textFallbackUrl}/${encodeURIComponent(prompt)}?${qs}`;
    try {
      const res = await fetchWithTimeout(url, { method: 'GET' });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`${provider.id} GET → HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      if (text.trim()) {
        return { text: text.trim(), model: provider.model, provider: provider.id, raw: null, viaFallback: 'GET' };
      }
    } catch (e) {
      lastErr = e;
    }
  }

  throw lastErr || new Error(`${provider.id} gagal`);
}

/** Streaming: hasilkan potongan teks dari SSE OpenAI-compatible. */
async function* streamProvider(provider, { messages, model, temperature, maxTokens, signal }) {
  const headers = authHeaders(provider);
  if (headers === null || !provider.endpoints || provider.endpoints.length === 0) {
    const err = new Error(`Provider ${provider.id} tidak bisa streaming`);
    err.skip = true;
    throw err;
  }

  const usedModel = provider.allowModelOverride && model ? model : provider.model;
  const body = { model: usedModel, messages, stream: true };
  if (typeof temperature === 'number') body.temperature = temperature;
  if (typeof maxTokens === 'number') body.max_tokens = maxTokens;

  const res = await fetch(provider.endpoints[0], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    const err = new Error(`${provider.id} stream → HTTP ${res.status}: ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices && json.choices[0] && (json.choices[0].delta || {});
        const piece = (delta && delta.content) || '';
        if (piece) yield piece;
      } catch (_) { /* abaikan baris rusak */ }
    }
  }
}

module.exports = { CATALOG, getProvider, defaultChain, chatProvider, streamProvider, timeoutMs, extractContent };
