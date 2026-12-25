'use strict';

const { getUpstreams, checkUpstream } = require('../lib/upstream');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }

  const upstreams = getUpstreams();
  const checks = await Promise.all(upstreams.map(checkUpstream));

  res.statusCode = 200;
  res.end(JSON.stringify({
    ok: true,
    service: 'opencode-gateway',
    time: new Date().toISOString(),
    mode: process.env.MODE || 'proxy',
    upstreams: checks,
    anyReachable: checks.some(c => c.reachable),
  }));
};
