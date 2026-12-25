'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

/** Mock server yang meniru OpenAI Chat Completions. */
function startMock(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => handler(req, res, body));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function okReply(res, text) {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }));
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk.toString(); },
    write(chunk) { this.body += chunk.toString(); },
  };
}

let goodServer, quotaServer, goodPort, quotaPort;

before(async () => {
  goodServer = await startMock((req, res) => okReply(res, 'jawaban dari provider kedua'));
  quotaServer = await startMock((req, res) => {
    res.statusCode = 402;
    res.setHeader('Retry-After', '30');
    res.end('kuota anonim habis');
  });
  goodPort = goodServer.address().port;
  quotaPort = quotaServer.address().port;
});

after(() => {
  goodServer.close();
  quotaServer.close();
});

beforeEach(() => {
  process.env.API_KEY = '';
  process.env.RATE_LIMIT_PER_MINUTE = '0';
  process.env.PROVIDER_TIMEOUT_MS = '3000';
  delete process.env.OPENCODE_BASE_URL;
  delete process.env.OPENAI_BASE_URL;
  // Matikan jalur cadangan GET (tuju host internet) supaya tes deterministik
  process.env.PROVIDER_POLLINATIONS_TEXTFALLBACK_URL = '';
});

// ── Provider & rantai ────────────────────────────────────────────────────────

test('runChain memakai provider pertama yang berhasil', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const { runChain } = require('../lib/chain');
  const result = await runChain({ messages: [{ role: 'user', content: 'halo' }] });

  assert.equal(result.text, 'jawaban dari provider kedua');
  assert.equal(result.provider, 'pollinations');
  assert.equal(result.noKey, true);
  assert.equal(result.attempts.length, 1);
});

test('fallback ke provider kedua saat provider pertama balas 402 (kuota)', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations,llm7';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${quotaPort}/v1/chat/completions`;
  process.env.PROVIDER_LLM7_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const { runChain } = require('../lib/chain');
  const result = await runChain({ messages: [{ role: 'user', content: 'halo' }] });

  assert.equal(result.provider, 'llm7');
  assert.equal(result.text, 'jawaban dari provider kedua');
  assert.equal(result.attempts[0].ok, false);
  assert.equal(result.attempts[0].status, 402);
  assert.equal(result.attempts[1].ok, true);
});

test('fallback saat provider pertama mati total (network error)', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations,llm7';
  process.env.PROVIDER_POLLINATIONS_URL = 'http://127.0.0.1:1/v1/chat/completions';
  process.env.PROVIDER_LLM7_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const { runChain } = require('../lib/chain');
  const result = await runChain({ messages: [{ role: 'user', content: 'halo' }] });
  assert.equal(result.provider, 'llm7');
});

test('semua provider gagal → error dengan daftar attempts', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${quotaPort}/v1/chat/completions`;

  const { runChain } = require('../lib/chain');
  await assert.rejects(
    () => runChain({ messages: [{ role: 'user', content: 'halo' }] }),
    (err) => {
      assert.equal(err.code, 'ALL_PROVIDERS_FAILED');
      assert.equal(err.attempts.length, 1);
      assert.equal(err.attempts[0].status, 402);
      return true;
    }
  );
});

test('400 dari provider TIDAK memicu fallback (kesalahan client)', async () => {
  const badServer = await startMock((req, res) => {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'bad request' }));
  });
  const badPort = badServer.address().port;
  process.env.PROVIDER_CHAIN = 'pollinations,llm7';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${badPort}/v1/chat/completions`;
  process.env.PROVIDER_LLM7_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const { runChain } = require('../lib/chain');
  await assert.rejects(
    () => runChain({ messages: [{ role: 'user', content: 'halo' }] }),
    (err) => {
      assert.equal(err.attempts.length, 1, 'harus berhenti di provider pertama');
      assert.equal(err.attempts[0].status, 400);
      return true;
    }
  );
  badServer.close();
});

// ── HTTP handler ─────────────────────────────────────────────────────────────

test('POST /api/chat tanpa API_KEY tetap jalan (mode tanpa key)', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const chat = require('../api/chat');
  const res = mockRes();
  await chat({ method: 'POST', headers: {}, body: { prompt: 'halo' } }, res);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.text, 'jawaban dari provider kedua');
  assert.equal(data.provider, 'pollinations');
  assert.equal(data.noKey, true);
});

test('POST /api/chat menerima format messages multi-turn + system', async () => {
  let received = null;
  const echoServer = await startMock((req, res, body) => {
    received = JSON.parse(body);
    okReply(res, 'ok');
  });
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${echoServer.address().port}/v1/chat/completions`;

  const chat = require('../api/chat');
  const res = mockRes();
  await chat({
    method: 'POST',
    headers: {},
    body: {
      system: 'Kamu ringkas.',
      messages: [
        { role: 'user', content: 'satu' },
        { role: 'assistant', content: 'dua' },
        { role: 'user', content: 'tiga' },
      ],
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(received.messages.length, 4);
  assert.equal(received.messages[0].role, 'system');
  assert.equal(received.messages[3].content, 'tiga');
  echoServer.close();
});

test('POST /api/chat tanpa prompt → 400', async () => {
  const chat = require('../api/chat');
  const res = mockRes();
  await chat({ method: 'POST', headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error, 'bad_request');
});

test('API_KEY diisi → request tanpa kunci ditolak 401', async () => {
  process.env.API_KEY = 'rahasia';
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;

  const chat = require('../api/chat');
  const res = mockRes();
  await chat({ method: 'POST', headers: {}, body: { prompt: 'halo' } }, res);
  assert.equal(res.statusCode, 401);

  const res2 = mockRes();
  await chat({ method: 'POST', headers: { 'x-api-key': 'rahasia' }, body: { prompt: 'halo' } }, res2);
  assert.equal(res2.statusCode, 200);
});

test('GET /api/models memuat daftar provider tanpa key', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations,llm7';
  const models = require('../api/models');
  const res = mockRes();
  await models({ method: 'GET', headers: {} }, res);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.deepEqual(data.chain, ['pollinations', 'llm7']);
  const poll = data.providers.find(p => p.id === 'pollinations');
  assert.equal(poll.noKey, true);
  assert.equal(poll.model, 'openai-fast');
});

test('rate limit aktif saat gateway terbuka', async () => {
  process.env.PROVIDER_CHAIN = 'pollinations';
  process.env.PROVIDER_POLLINATIONS_URL = `http://127.0.0.1:${goodPort}/v1/chat/completions`;
  process.env.RATE_LIMIT_PER_MINUTE = '2';
  process.env.API_KEY = '';

  const chat = require('../api/chat');
  const headers = { 'x-forwarded-for': '10.9.9.9' };
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const res = mockRes();
    await chat({ method: 'POST', headers, body: { prompt: 'halo' } }, res);
    codes.push(res.statusCode);
  }
  assert.equal(codes[0], 200);
  assert.equal(codes[1], 200);
  assert.equal(codes[2], 429, 'request ke-3 harus kena limit');
  process.env.RATE_LIMIT_PER_MINUTE = '0';
});
