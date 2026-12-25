'use strict';

const { getUpstreams, basicAuthHeader, fetchWithTimeout } = require('./upstream');

/**
 * Unified chat: satu endpoint untuk semua versi OpenCode (v1 & v2).
 *
 * Alur:
 *   1. Buat session (jika sessionId tidak diberikan)
 *   2. Kirim prompt dan tunggu selesai
 *   3. Ekstrak teks jawaban
 *
 * v2: POST /api/session → POST /api/session/{id}/prompt
 * v1: POST /session     → POST /session/{id}/message
 *
 * Mencoba v2 dulu, lalu v1. Setiap langkah juga mencoba upstream
 * berikutnya jika yang pertama tidak terjangkau (fallback otomatis).
 */

function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const a = basicAuthHeader();
  if (a) h['Authorization'] = a;
  return h;
}

async function postJson(upstream, path, body) {
  const res = await fetchWithTimeout(
    `${upstream.baseUrl}/${path}`,
    { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) }
  );
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, ok: res.ok, json, text };
}

function extractText(payload) {
  if (!payload) return '';
  // Bentuk v2/v1: { parts: [{type:'text', text}] } atau { info, parts }
  const parts = payload.parts || payload.data?.parts || [];
  if (Array.isArray(parts)) {
    return parts.filter(p => p && p.type === 'text' && typeof p.text === 'string')
      .map(p => p.text).join('\n');
  }
  if (typeof payload.text === 'string') return payload.text;
  if (typeof payload.message === 'string') return payload.message;
  return '';
}

function extractSessionId(payload) {
  if (!payload) return null;
  return payload.id || payload.data?.id || payload.sessionID || null;
}

async function createSession(upstream, title) {
  // v2 dulu
  let r = await postJson(upstream, 'api/session', title ? { title } : {});
  if (r.ok && extractSessionId(r.json)) return extractSessionId(r.json);
  // v1
  r = await postJson(upstream, 'session', title ? { title } : {});
  if (r.ok && extractSessionId(r.json)) return extractSessionId(r.json);
  throw new Error(`Gagal membuat session (status ${r.status}): ${r.text.slice(0, 300)}`);
}

async function sendPrompt(upstream, sessionId, { prompt, model, agent }) {
  const textPart = { type: 'text', text: prompt };
  // v2
  let body = { parts: [textPart] };
  if (model) body.model = model;
  if (agent) body.agent = agent;
  let r = await postJson(upstream, `api/session/${sessionId}/prompt`, body);
  if (r.ok) return r.json;
  // v1
  r = await postJson(upstream, `session/${sessionId}/message`, body);
  if (r.ok) return r.json;
  throw new Error(`Gagal mengirim prompt (status ${r.status}): ${r.text.slice(0, 300)}`);
}

async function chat({ prompt, model, agent, sessionId, title }) {
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    const err = new Error('Field "prompt" wajib diisi (string tidak kosong).');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const upstreams = getUpstreams();
  if (upstreams.length === 0) {
    const err = new Error('Tidak ada upstream OpenCode yang dikonfigurasi. Set OPENCODE_BASE_URL.');
    err.code = 'NO_UPSTREAM';
    throw err;
  }

  let lastError = null;
  for (const upstream of upstreams) {
    try {
      const sid = sessionId || await createSession(upstream, title);
      const reply = await sendPrompt(upstream, sid, { prompt, model, agent });
      return {
        sessionId: sid,
        text: extractText(reply),
        raw: reply,
        source: upstream.name,
      };
    } catch (err) {
      lastError = err;
      // Jika error karena upstream down (network), coba berikutnya.
      // Jika 4xx dari server, tetap coba berikutnya agar konsisten fallback.
      continue;
    }
  }
  const err = lastError || new Error('Semua upstream tidak terjangkau.');
  err.code = err.code || 'ALL_UPSTREAMS_DOWN';
  throw err;
}

module.exports = { chat, extractText, extractSessionId };
