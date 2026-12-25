'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

// Mock upstream OpenCode v2
function startMockUpstream() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/info') {
          res.end(JSON.stringify({ version: '2.0.0-mock' }));
        } else if (req.url === '/api/session' && req.method === 'POST') {
          res.end(JSON.stringify({ id: 'ses_mock123' }));
        } else if (req.url === '/api/session/ses_mock123/prompt' && req.method === 'POST') {
          res.end(JSON.stringify({ parts: [{ type: 'text', text: 'Halo dari mock!' }] }));
        } else {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'not found' }));
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk.toString(); },
  };
}

test('chat via mock upstream v2', async () => {
  const upstream = await startMockUpstream();
  const port = upstream.address().port;
  process.env.OPENCODE_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.OPENCODE_FALLBACK_URL = '';
  process.env.API_KEY = 'test-key';

  // fresh require agar env terbaca
  delete require.cache[require.resolve('../lib/router')];
  delete require.cache[require.resolve('../lib/upstream')];
  const { chat } = require('../lib/router');

  const result = await chat({ prompt: 'halo' });
  assert.equal(result.sessionId, 'ses_mock123');
  assert.equal(result.text, 'Halo dari mock!');
  assert.equal(result.source, 'primary');

  upstream.close();
});

test('fallback ke upstream kedua jika primary down', async () => {
  const upstream = await startMockUpstream();
  const port = upstream.address().port;
  process.env.OPENCODE_BASE_URL = 'http://127.0.0.1:1'; // port mati
  process.env.OPENCODE_FALLBACK_URL = `http://127.0.0.1:${port}`;
  process.env.API_KEY = 'test-key';

  delete require.cache[require.resolve('../lib/router')];
  delete require.cache[require.resolve('../lib/upstream')];
  const { chat } = require('../lib/router');

  const result = await chat({ prompt: 'halo' });
  assert.equal(result.text, 'Halo dari mock!');
  assert.equal(result.source, 'fallback');

  upstream.close();
});

test('health endpoint', async () => {
  const upstream = await startMockUpstream();
  const port = upstream.address().port;
  process.env.OPENCODE_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.OPENCODE_FALLBACK_URL = '';

  delete require.cache[require.resolve('../api/health')];
  delete require.cache[require.resolve('../lib/upstream')];
  const health = require('../api/health');

  const res = mockRes();
  await health({ method: 'GET', headers: {} }, res);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, true);
  assert.equal(data.anyReachable, true);

  upstream.close();
});
