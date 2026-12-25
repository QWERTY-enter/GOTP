'use strict';

const { getProvider, defaultChain, timeoutMs } = require('../lib/providers');
const { getUpstreams, checkUpstream } = require('../lib/upstream');

/**
 * Probe sederhana: "terjangkau" = ada balasan HTTP apa pun dari host
 * (bahkan 405/401 berarti host hidup). Network error/timeout = mati.
 */
async function probeProvider(provider) {
  const url = provider.endpoints && provider.endpoints[0];
  if (!url) return { id: provider.id, reachable: false, reason: 'belum dikonfigurasi' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(6000, timeoutMs()));
  const started = Date.now();
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    return {
      id: provider.id,
      reachable: true,
      status: res.status,
      ms: Date.now() - started,
      model: provider.model,
      noKey: provider.noKey,
      limits: provider.limits,
    };
  } catch (err) {
    return {
      id: provider.id,
      reachable: false,
      ms: Date.now() - started,
      reason: String(err.message || err).slice(0, 120),
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }

  const chain = defaultChain();
  const checks = [];

  for (const id of chain) {
    if (id === 'opencode') {
      for (const up of await Promise.all(getUpstreams().map(checkUpstream))) {
        checks.push({ id: 'opencode', ...up });
      }
      continue;
    }
    const p = getProvider(id);
    if (!p) {
      checks.push({ id, reachable: false, reason: 'provider tidak dikenal' });
      continue;
    }
    checks.push(await probeProvider(p));
  }

  res.statusCode = 200;
  res.end(JSON.stringify({
    ok: true,
    service: 'opencode-gateway',
    time: new Date().toISOString(),
    requiresApiKey: Boolean((process.env.API_KEY || '').trim()),
    mode: (process.env.API_KEY || '').trim() ? 'protected' : 'open-no-key',
    chain,
    providers: checks,
    anyReachable: checks.some(c => c.reachable),
  }, null, 2));
};
