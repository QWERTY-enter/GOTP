#!/usr/bin/env bash
# Bootstrap 9Router di VPS/host dengan root + terminal (Ubuntu/Debian, incl. Oracle Cloud Always Free).
#
# Pemakaian:
#   sudo bash bootstrap.sh                       # Docker saja, akses lokal
#   sudo bash bootstrap.sh --caddy 9r.domain.com # + HTTPS otomatis via Caddy
#   sudo bash bootstrap.sh --tunnel              # + Cloudflare quick tunnel (URL sementara)
#
# Setelah selesai: buka URL dashboard, login, atur semua dari UI 9Router.
set -euo pipefail

DIR=/opt/9router
CADDY_DOMAIN=""
USE_TUNNEL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --caddy)  CADDY_DOMAIN="${2:-}"; [[ -z "$CADDY_DOMAIN" ]] && { echo "--caddy butuh domain"; exit 1; }; shift 2;;
    --tunnel) USE_TUNNEL=1; shift;;
    --dir)    DIR="$2"; shift 2;;
    *) echo "Arg tidak dikenal: $1"; exit 1;;
  esac
done

if [[ $EUID -ne 0 ]]; then echo "Jalankan dengan sudo/root."; exit 1; fi

echo "==> 1/6 Memasang Docker (jika belum ada)"
if ! command -v docker >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg openssl >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc 2>/dev/null \
    || curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null
fi
docker --version
docker compose version >/dev/null

echo "==> 2/6 Menyiapkan direktori ${DIR}"
mkdir -p "$DIR"
cp -n docker-compose.yml "$DIR/docker-compose.yml"
cp -n .env.example "$DIR/.env.example" 2>/dev/null || true

echo "==> 3/6 Membuat .env dengan rahasia acak"
if [[ ! -f "$DIR/.env" ]]; then
  JWT="$(openssl rand -hex 32)"
  PASS="$(openssl rand -base64 18 | tr -d '/+=' | head -c 20)"
  BASE="http://127.0.0.1:20128"
  if [[ -n "$CADDY_DOMAIN" ]]; then BASE="https://${CADDY_DOMAIN}"; fi
  cat > "$DIR/.env" <<EOF
BASE_URL=${BASE}
JWT_SECRET=${JWT}
INITIAL_PASSWORD=${PASS}
EOF
  chmod 600 "$DIR/.env"
  echo "    Password awal: ${PASS}  (tersimpan di ${DIR}/.env)"
else
  echo "    .env sudah ada — dilewati (tidak menimpa kredensial lama)"
fi

echo "==> 4/6 Menjalankan container"
cd "$DIR"
docker compose pull -q
docker compose up -d
sleep 3
docker compose ps

echo "==> 5/6 Menunggu 9Router siap"
for i in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:20128/" -o /dev/null 2>/dev/null; then
    echo "    9Router merespons."
    break
  fi
  sleep 2
  [[ $i -eq 45 ]] && echo "    (belum merespons, cek: docker compose logs -f 9router)"
done

echo "==> 6/6 Akses publik"
if [[ -n "$CADDY_DOMAIN" ]]; then
  echo "    Memasang Caddy untuk ${CADDY_DOMAIN}"
  if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https >/dev/null
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
      | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
      > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq && apt-get install -y -qq caddy >/dev/null
  fi
  sed "s/9r.domainmu.com/${CADDY_DOMAIN}/" Caddyfile > /etc/caddy/Caddyfile
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
  echo "    Dashboard: https://${CADDY_DOMAIN}"
elif [[ "$USE_TUNNEL" -eq 1 ]]; then
  echo "    Memasang cloudflared (quick tunnel)"
  if ! command -v cloudflared >/dev/null 2>&1; then
    curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 \
      -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared
  fi
  echo "    Menjalankan tunnel di background (URL muncul di /var/log/cloudflared-9router.log)"
  nohup cloudflared tunnel --url http://127.0.0.1:20128 \
    > /var/log/cloudflared-9router.log 2>&1 &
  sleep 6
  grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' /var/log/cloudflared-9router.log | head -n1 \
    | { read -r URL; echo "    URL sementara: ${URL}"; echo "    Ingat: URL ini berubah tiap restart. Untuk permanen pakai --caddy <domain>."; }
else
  echo "    Hanya lokal. Buka lewat SSH tunnel dari komputermu:"
  echo "      ssh -L 20128:127.0.0.1:20128 user@ip-server"
  echo "      lalu buka http://localhost:20128"
  echo "    Untuk HTTPS permanen: ulangi dengan --caddy <domain>"
fi

echo
echo "Selesai. Semua pengaturan (provider, API key, routing, log) diatur dari UI 9Router."
echo "Perintah harian:"
echo "  cd ${DIR} && docker compose logs -f 9router   # lihat log"
echo "  cd ${DIR} && docker compose pull && docker compose up -d   # update"
echo "  cd ${DIR} && docker compose restart 9router   # restart"
