#!/usr/bin/env bash
# Contoh pemakaian API via curl.
# Ganti BASE dengan URL gateway-mu (lokal atau Vercel).
set -euo pipefail
BASE="${BASE:-https://gotp.vercel.app}"
API_KEY="${API_KEY:-isi-kunci}"

echo "== Health =="
curl -s "$BASE/api/health" | python3 -m json.tool

echo -e "\n== Chat =="
curl -s -X POST "$BASE/api/chat" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $API_KEY" \
  -d '{"prompt":"Jelaskan apa itu OpenCode dalam 2 kalimat."}' | python3 -m json.tool

echo -e "\n== Proxy transparan (info server) =="
curl -s "$BASE/api/opencode/api/info" -H "x-api-key: $API_KEY" | head -c 500; echo
