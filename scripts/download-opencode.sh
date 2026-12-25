#!/usr/bin/env bash
# Download binary OpenCode ke ./bin/opencode untuk mode one-shot di Vercel.
# CATATAN: binary ~50-100MB. Vercel membatasi bundle 250MB, jadi ini opsional.
# Mode default yang direkomendasikan tetap MODE=proxy (server persisten di luar Vercel).
set -euo pipefail

OS="$(uname -s)"
ARCH="$(uname -m)"
mkdir -p bin

case "$OS-$ARCH" in
  Linux-x86_64)  URL="https://opencode.ai/update/api/latest/cli/opencode/opencode-linux-x64.tar.gz"; TAR=1;;
  Linux-aarch64) URL="https://opencode.ai/update/api/latest/cli/opencode/opencode-linux-arm64.tar.gz"; TAR=1;;
  Darwin-arm64)  URL="https://opencode.ai/update/api/latest/cli/opencode/opencode-darwin-arm64.zip"; TAR=0;;
  Darwin-x86_64) URL="https://opencode.ai/update/api/latest/cli/opencode/opencode-darwin-x64.zip"; TAR=0;;
  *) echo "Platform tidak didukung: $OS-$ARCH"; exit 1;;
esac

echo "==> Download: $URL"
curl -fsSL "$URL" -o /tmp/opencode-dl
if [[ "$TAR" -eq 1 ]]; then
  tar -xzf /tmp/opencode-dl -C bin/
else
  unzip -o /tmp/opencode-dl -d bin/ >/dev/null
fi
chmod +x bin/opencode
./bin/opencode --version
echo "OK: ./bin/opencode siap. Set MODE=run di Vercel jika ingin one-shot."
