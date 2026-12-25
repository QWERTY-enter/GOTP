'use strict';

/**
 * Auth gateway: jika API_KEY diset, request wajib membawa kunci yang sama
 * lewat header `x-api-key` atau `Authorization: Bearer <kunci>`.
 * Jika API_KEY kosong → mode dev (semua request diizinkan, tapi log warning).
 */
function checkApiKey(req) {
  const expected = (process.env.API_KEY || '').trim();
  if (!expected) return { ok: true, devMode: true };

  const headerKey = (req.headers['x-api-key'] || '').toString().trim();
  const auth = (req.headers['authorization'] || '').toString().trim();
  const bearer = auth.toLowerCase().startsWith('bearer ')
    ? auth.slice(7).trim()
    : '';

  if (headerKey === expected || bearer === expected) {
    return { ok: true, devMode: false };
  }
  return { ok: false, devMode: false };
}

function unauthorized(res) {
  res.statusCode = 401;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    error: 'unauthorized',
    message: 'Header x-api-key tidak valid atau tidak ada.',
  }));
}

module.exports = { checkApiKey, unauthorized };
