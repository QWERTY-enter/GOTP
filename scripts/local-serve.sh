#!/usr/bin/env bash
# Jalankan `opencode serve` di perangkat lokal (primary upstream).
# Pakai: bash scripts/local-serve.sh [--port 4096] [--tunnel]
set -euo pipefail

PORT=4096
TUNNEL=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2;;
    --tunnel) TUNNEL=1; shift;;
    *) echo "Arg tidak dikenal: $1"; exit 1;;
  esac
done

# 1) Install opencode jika belum ada (OpenCode 2)
if ! command -v opencode >/dev/null 2>&1; then
  echo "==> Install OpenCode 2..."
  curl -fsSL https://opencode.ai/v2/install | bash
  export PATH="$HOME/.opencode/bin:$PATH"
fi
opencode --version

# 2) Password server (wajib untuk produksi)
if [[ -z "${OPENCODE_SERVER_PASSWORD:-}" ]]; then
  if [[ -f .opencode-password ]]; then
    OPENCODE_SERVER_PASSWORD="$(cat .opencode-password)"
  else
    OPENCODE_SERVER_PASSWORD="$(openssl rand -base64 24 2>/dev/null || head -c 32 /dev/urandom | base64)"
    echo "$OPENCODE_SERVER_PASSWORD" > .opencode-password
    chmod 600 .opencode-password
    echo "==> Password baru disimpan di .opencode-password"
  fi
  export OPENCODE_SERVER_PASSWORD
fi
export OPENCODE_SERVER_USERNAME="${OPENCODE_SERVER_USERNAME:-opencode}"

echo "==> Menjalankan opencode serve di 0.0.0.0:${PORT}"
echo "    Username: ${OPENCODE_SERVER_USERNAME}"
echo "    Password: (dari env / .opencode-password)"

if [[ "$TUNNEL" -eq 1 ]]; then
  echo "==> Tunnel: jalankan di terminal lain salah satu:"
  echo "    cloudflare: cloudflared tunnel --url http://127.0.0.1:${PORT}"
  echo "    ngrok:      ngrok http ${PORT}"
  echo "    Lalu set OPENCODE_BASE_URL=https://<url-tunnel> di Vercel."
fi

exec opencode serve --hostname 0.0.0.0 --port "${PORT}"
