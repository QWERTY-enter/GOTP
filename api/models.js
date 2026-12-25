'use strict';

const { CATALOG, getProvider, defaultChain } = require('../lib/providers');
const { getUpstreams } = require('../lib/upstream');

/**
 * GET /api/models
 * Daftar provider tanpa-key + model default, plus urutan rantai fallback.
 */
module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }

  const chain = defaultChain();
  const providers = Object.keys(CATALOG).map((id) => {
    const p = getProvider(id);
    return {
      id: p.id,
      label: p.label,
      noKey: p.noKey,
      model: p.model,
      allowModelOverride: p.allowModelOverride,
      supportsStream: p.supportsStream,
      limits: p.limits,
      note: p.note,
      docs: p.docs,
      configured: id === 'opencode'
        ? getUpstreams().length > 0
        : (p.endpoints && p.endpoints.length > 0),
    };
  });

  res.statusCode = 200;
  res.end(JSON.stringify({
    chain,
    defaultProvider: chain[0] || null,
    providers: providers.concat([{
      id: 'opencode',
      label: 'OpenCode server',
      noKey: false,
      model: 'via opencode serve',
      configured: getUpstreams().length > 0,
      limits: 'tergantung host opencode',
      note: 'Opsional. Aktif jika OPENCODE_BASE_URL diisi.',
    }]),
  }, null, 2));
};
