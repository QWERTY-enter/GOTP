'use strict';

/**
 * Rantai provider dengan fallback otomatis.
 *
 * Fallback dijalankan untuk: network error, timeout, 402 (kuota habis),
 * 429 (rate limit), 5xx, dan 404 (endpoint tidak ada).
 * Tidak fallback untuk 400/422 — itu kesalahan request dari client.
 */

const { getProvider, defaultChain, chatProvider } = require('./providers');

function shouldFallback(err) {
  if (!err) return true;
  if (err.skip) return true;                 // provider belum dikonfigurasi
  if (typeof err.status !== 'number') return true; // network/timeout
  if (err.status === 0) return true;
  if (err.status === 402) return true;       // kuota/rate
  if (err.status === 404) return true;
  if (err.status === 408) return true;
  if (err.status === 429) return true;
  if (err.status >= 500) return true;
  return false;                              // 400/401/403/422 → berhenti
}

/** Bangun daftar provider aktif (id + definisi), termasuk 'opencode' khusus. */
function resolveChain(requested) {
  const ids = requested && requested !== 'auto' ? [requested] : defaultChain();
  const out = [];
  for (const id of ids) {
    if (id === 'opencode') { out.push({ id: 'opencode', special: true }); continue; }
    const p = getProvider(id);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Kirim chat lewat rantai provider sampai satu berhasil.
 * @returns {{text, provider, model, attempts, noKey}}
 */
async function runChain({ messages, model, temperature, maxTokens, providerId }) {
  const chain = resolveChain(providerId);
  if (chain.length === 0) {
    const err = new Error('Tidak ada provider yang tersedia. Periksa PROVIDER_CHAIN.');
    err.code = 'NO_PROVIDER';
    throw err;
  }

  const attempts = [];
  let lastErr = null;

  for (const entry of chain) {
    const started = Date.now();
    try {
      if (entry.special && entry.id === 'opencode') {
        const { chat } = require('./router');
        const prompt = messages.filter(m => m.role !== 'system').map(m => m.content).join('\n\n');
        const result = await chat({
          prompt,
          model,
          sessionId: undefined,
        });
        attempts.push({ provider: 'opencode', ok: true, ms: Date.now() - started, source: result.source });
        return {
          text: result.text,
          provider: 'opencode',
          model: model || 'opencode',
          sessionId: result.sessionId,
          attempts,
          noKey: false,
        };
      }

      const result = await chatProvider(entry, { messages, model, temperature, maxTokens });
      attempts.push({ provider: entry.id, ok: true, ms: Date.now() - started, model: result.model });
      return {
        text: result.text,
        provider: result.provider,
        model: result.model,
        via: result.viaFallback || 'POST',
        attempts,
        noKey: entry.noKey !== false,
        raw: result.raw,
      };
    } catch (err) {
      const status = typeof err.status === 'number' ? err.status : null;
      attempts.push({
        provider: entry.id,
        ok: false,
        ms: Date.now() - started,
        status,
        error: String(err.message || err).slice(0, 160),
      });
      lastErr = err;
      if (!shouldFallback(err)) break;
      continue;
    }
  }

  const err = lastErr || new Error('Semua provider gagal.');
  err.attempts = attempts;
  err.code = err.code || 'ALL_PROVIDERS_FAILED';
  throw err;
}

module.exports = { runChain, resolveChain, shouldFallback };
