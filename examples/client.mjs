/**
 * Client Node dengan fallback otomatis: lokal dulu, lalu Vercel.
 * Pakai: node examples/client.mjs "prompt kamu"
 * Env: LOCAL_URL, VERCEL_URL, API_KEY
 */
const prompt = process.argv.slice(2).join(' ') || 'Halo, jelaskan apa itu OpenCode dalam 2 kalimat.';
const LOCAL_URL = process.env.LOCAL_URL || 'http://127.0.0.1:3000';
const VERCEL_URL = process.env.VERCEL_URL || '';
const API_KEY = process.env.API_KEY || '';

async function call(base) {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY },
    body: JSON.stringify({ prompt }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${base} → ${res.status}: ${data.message || JSON.stringify(data)}`);
  return data;
}

const targets = [LOCAL_URL, VERCEL_URL].filter(Boolean);
for (const base of targets) {
  try {
    console.log(`→ ${base}`);
    const data = await call(base);
    console.log(`\n[session ${data.sessionId} via ${data.source}]\n${data.text}`);
    process.exit(0);
  } catch (e) {
    console.error(`  gagal: ${e.message}`);
  }
}
console.error('Semua endpoint gagal.');
process.exit(1);
