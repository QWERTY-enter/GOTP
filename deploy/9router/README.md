# Menjalankan 9Router dengan kontrol penuh (root + terminal)

## Bisakah 9Router di-deploy ke Vercel?

**Tidak.** Ini bukan soal konfigurasi — memang tidak mungkin. Bukti dari repo `decolua/9router`:

| Yang dibutuhkan 9Router | Kenyataannya di Vercel |
|---|---|
| Database SQLite di disk (`$DATA_DIR/db/data.sqlite`, lewat `sql.js`) | Filesystem read-only. `/tmp` ephemeral dan **beda instance** tiap invocation |
| Proses Node yang hidup terus (`custom-server.js`, `next build --webpack`) | Fungsi serverless: mati setelah request, maks 300 detik (Hobby) |
| Dua container (`9router` + sidecar `headroom` di :8787) | Tidak ada konsep sidecar atau jaringan antar-service |
| OAuth callback di port lokal `1455` | Tidak ada loopback listener |
| **Root + terminal** untuk mengatur semuanya | Vercel **tidak pernah** memberi shell, root, atau SSH — hanya menerima HTTP |
| Volume persisten `9router-data:/app/data` | Tidak ada volume persisten di Hobby |

Kesimpulan: 9Router harus jalan di host yang punya **disk persisten + proses panjang + shell**. Vercel hanya bisa jadi *proxy tipis* di depannya kalau kamu mau URL `*.vercel.app`.

## Pilihan host — mana yang memberi root + terminal

| Host | root? | Terminal/SSH? | Biaya | Catatan |
|---|---|---|---|---|
| **Oracle Cloud Always Free** (ARM Ampere, 4 OCPU / 24 GB) | ✅ | ✅ SSH | **Gratis permanen** | Paling pas: RAM besar, disk 200 GB, tidak tidur |
| VPS murah (Hetzner / DigitalOcean / Vultr) | ✅ | ✅ SSH | ~$4–6/bln | Paling simpel & cepat |
| **Perangkat sendiri** (Termux + proot Ubuntu, atau Docker di PC) | ✅ (proot) | ✅ | Gratis | Sesuai ide awalmu; batasnya baterai & koneksi |
| Railway / Render / Koyeb | ❌ | ❌ (log saja) | free terbatas | Docker jalan, tapi tak ada shell |
| Hugging Face Spaces (Docker) | ❌ | ❌ | gratis | Storage ephemeral kecuali persistent (berbayar) |
| **Vercel** | ❌ | ❌ | gratis | Hanya untuk proxy tipis |

Rekomendasi: **Oracle Cloud Always Free** kalau mau gratis permanen, atau **VPS $4** kalau mau selesai dalam 10 menit.

## Cara deploy (satu kali setup)

```bash
# di server, sebagai root
git clone <repo-ini> /tmp/gotp
cd /tmp/gotp/deploy/9router

sudo bash bootstrap.sh --caddy 9r.domainmu.com    # HTTPS otomatis via Caddy
# atau tanpa domain, pakai tunnel sementara:
sudo bash bootstrap.sh --tunnel
# atau akses lokal via SSH tunnel saja:
sudo bash bootstrap.sh
```

Script akan: install Docker → buat `.env` dengan `JWT_SECRET` & `INITIAL_PASSWORD` acak → `docker compose up -d` → pasang Caddy (HTTPS otomatis) atau cloudflared → menunggu 9Router merespons → mencetak URL.

Setelah itu **semua diatur dari UI 9Router**: tambah provider, API key, routing, fallback, log, biaya. Tidak perlu kembali ke dashboard hosting.

Login pertama: password ada di `/opt/9router/.env` (`INITIAL_PASSWORD`).

Endpoint OpenAI-compatible: `https://9r.domainmu.com/v1`

## Perintah harian

```bash
cd /opt/9router
docker compose logs -f 9router          # log
docker compose pull && docker compose up -d   # update
docker compose restart 9router          # restart
```

Backup (semua state ada di satu volume):

```bash
docker run --rm -v 9router-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/9router-$(date +%F).tar.gz -C /data .
```

## Keamanan (penting)

- Container di-bind ke `127.0.0.1:20128` — **tidak** terbuka langsung ke internet. Akses publik lewat Caddy/Cloudflare Tunnel yang menangani TLS.
- Batasi port SSH ke IP-mu, dan matikan login password SSH (`PasswordAuthentication no`).
- `.env` berisi `JWT_SECRET` dan password awal — `chmod 600`, jangan di-commit.
- 9Router menyimpan API key provider milikmu di dalam volume; backup file itu sama sensitifnya dengan kunci aslinya.
- Kalau memakai Cloudflare quick tunnel, URL-nya publik dan berubah tiap restart — hanya untuk uji coba, bukan produksi.

## Kalau tetap mau URL `*.vercel.app`

Deploy repo ini ke Vercel (gratis), lalu set:

```env
API_KEY=<kunci>
OPENCODE_BASE_URL=https://9r.domainmu.com/v1    # 9Router OpenAI-compatible
```

Gateway di repo ini akan meneruskan request dan — kalau 9Router mati — fallback ke provider keyless. Vercel jadi pintu depan; 9Router tetap rumah tempat kamu memegang kendali.
