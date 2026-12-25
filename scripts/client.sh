#!/usr/bin/env bash
# Client CLI: panggil API dari perangkat dengan fallback otomatis.
# Pakai:
#   ./scripts/client.sh "jelaskan fungsi ini"                 # coba lokal dulu, lalu Vercel
#   ./scripts/client.sh "prompt" --vercel                     # paksa Vercel
#   ./scripts/client.sh "prompt" --local                      # paksa lokal
# Env:
#   LOCAL_URL   (default http://127.0.0.1:3000)
#   VERCEL_URL  (mis. https://gotp.vercel.app)
#   API_KEY     (kunci gateway)
set -euo pipefail

PROMPT="${1:-}"
MODE="${2:-auto}"
if [[ -z "$PROMPT" ]]; then
  echo "Pakai: $0 \"prompt kamu\" [--local|--vercel]"
  exit 1
fi

LOCAL_URL="${LOCAL_URL:-http://127.0.0.1:3000}"
VERCEL_URL="${VERCEL_URL:-}"

call() {
  local base="$1"
  curl -fsS --max-time 290 -X POST "$base/api/chat" \
    -H "Content-Type: application/json" \
    -H "x-api-key: ${API_KEY:-}" \
    -d "{\"prompt\": $(printf '%s' "$PROMPT" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')}"
}

try_local() {
  echo "→ Mencoba LOCAL ($LOCAL_URL)..." >&2
  call "$LOCAL_URL"
}
try_vercel() {
  if [[ -z "$VERCEL_URL" ]]; then echo "VERCEL_URL belum diset." >&2; return 1; fi
  echo "→ Mencoba VERCEL ($VERCEL_URL)..." >&2
  call "$VERCEL_URL"
}

case "$MODE" in
  --local)  try_local;;
  --vercel) try_vercel;;
  *)        try_local || try_vercel;;
esac
