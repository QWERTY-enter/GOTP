'use strict';

const { checkApiKey, unauthorized } = require('../lib/auth');
const { chat } = require('../lib/router');

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string' && req.body) {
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

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed', message: 'Gunakan POST.' }));
  }

  const auth = checkApiKey(req);
  if (!auth.ok) return unauthorized(res);

  let body;
  try {
    body = await readBody(req);
  } catch (_) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'bad_request', message: 'Body harus JSON valid.' }));
  }

  try {
    const result = await chat({
      prompt: body.prompt,
      model: body.model || process.env.OPENCODE_MODEL || undefined,
      agent: body.agent || process.env.OPENCODE_AGENT || undefined,
      sessionId: body.sessionId || body.sessionID || undefined,
      title: body.title || undefined,
    });
    res.setHeader('X-Opencode-Source', result.source);
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (err) {
    if (err.code === 'BAD_REQUEST') {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'bad_request', message: err.message }));
    }
    if (err.code === 'NO_UPSTREAM') {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: 'no_upstream', message: err.message }));
    }
    res.statusCode = 502;
    res.end(JSON.stringify({ error: 'upstream_error', message: err.message }));
  }
};
