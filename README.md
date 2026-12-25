# OpenCode Gateway — Satu API dari Perangkat, Vercel, dan Provider Gratis

Ada **dua mode**. Pilih sesuai kebutuhan:

| | Mode A: Tanpa OpenCode & tanpa API key | Mode B: Dengan OpenCode / 9Router |
|---|---|---|
| Install di perangkat | ❌ tidak perlu | ✅ perlu (`opencode serve`) |
| API key | ❌ tidak perlu | opsional |
| Jalan di Vercel Hobby | ✅ ya, langsung | ⚠️ hanya sebagai proxy |
| Kontrol penuh (root/terminal) | ❌ | ✅ di host sendiri |

**Mode A** memakai provider LLM publik tanpa key (pollinations, LLM7, APIsFreeLLM, JarvisClaw) dengan fallback otomatis antar-provider. Deploy ke Vercel → langsung dapat `https://<project>.vercel.app/api/chat`.

**Mode B** memakai `opencode serve` di perangkat/VPS, atau 9Router, sebagai upstream — Vercel jadi pintu depan. Lihat `deploy/9router/README.md`.

---

## Mulai cepat (Mode A)

```bash
# lokal
node server.js
curl -X POST http://127.0.0.1:3000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Jelaskan apa itu OpenCode dalam 2 kalimat."}'
```

Tanpa key, tanpa setup apa pun.

---

# Bagian lama: Mode B (OpenCode sebagai upstream)

Sistem ini membuat **OpenCode** bisa dipakai lewat **API HTTP**, dari **perangkatmu** maupun dari **Vercel**, dengan **fallback otomatis**: kalau perangkat lokal sedang limit / mati, request otomatis dialihkan ke upstream cloud.

> **Penting — kenapa tidak "install opencode langsung di Vercel"?**
> Vercel Functions itu *serverless*: tidak ada proses yang hidup terus-menerus, filesystem read-only (kecuali `/tmp`), dan setiap invocation dibatasi (maks 300 detik di Hobby, bundle maks 250MB). Perintah `opencode serve` butuh daemon persisten + sesi + database — itu **tidak bisa jalan langsung di Vercel**.
> Solusi yang benar: **Vercel jadi API Gateway** (ringan, tanpa dependensi), sedangkan `opencode serve` jalan di tempat yang memang persisten — **perangkatmu** (primary) atau **host cloud** seperti Railway/Fly/VPS via Docker (fallback). Gateway yang di-deploy ke Vercel inilah yang kamu panggil dari mana saja.

---

## Arsitektur

```
┌─────────────┐      ┌──────────────────────┐      ┌────────────────────────┐
│  Perangkat  │─────▶│  Vercel Gateway      │─────▶│  PRIMARY: opencode     │
│  (HP/laptop)│      │  (repo ini, api/*)   │      │  serve di perangkatmu  │
│  via API    │      │  - auth API_KEY      │      │  (atau via tunnel)     │
└─────────────┘      │  - fallback otomatis │      └────────────────────────┘
                     │  - proxy + chat      │      ┌────────────────────────┐
                     └──────────────────────┘─────▶│  FALLBACK: opencode    │
                                                   │  serve di cloud (Docker│
                                                   │  Railway/Fly/VPS)      │
                                                   └────────────────────────┘
```

- **Perangkat limit / offline?** Gateway otomatis coba upstream berikutnya (header respons `X-Opencode-Source: primary|fallback`).
- **Mau langsung ke lokal tanpa Vercel?** Jalankan `node server.js` — endpointnya identik.

---

## Endpoint API

| Method | Path | Fungsi |
|--------|------|--------|
| `GET` | `/api/health` | Status gateway + apakah upstream terjangkau (publik) |
| `POST` | `/api/chat` | Chat terpadu: buat session + kirim prompt + tunggu selesai |
| `ANY` | `/api/opencode/*` | Proxy transparan ke `opencode serve` (semua endpoint asli, termasuk SSE `/event`) |

### `POST /api/chat`

```json
{
  "prompt": "Jelaskan apa itu OpenCode dalam 2 kalimat.",
  "model": "anthropic/claude-sonnet-4-6",
  "agent": "build",
  "sessionId": "ses_xxx",
  "title": "Tanya pertama"
}
```

Respons:

```json
{
  "sessionId": "ses_xxx",
  "text": "OpenCode adalah...",
  "raw": { "...": "respons mentah dari opencode" },
  "source": "primary"
}
```

- `prompt` wajib. `model`, `agent`, `sessionId`, `title` opsional.
- Mendukung **OpenCode v2** (`/api/session`, `/api/session/{id}/prompt`) dan **v1** (`/session`, `/session/{id}/message`) — otomatis.
- Auth: header `x-api-key: <API_KEY>` (atau `Authorization: Bearer <API_KEY>`).

### Proxy transparan

Semua yang bisa dilakukan `opencode serve` bisa dipanggil lewat gateway, contoh:

```bash
curl "$BASE/api/opencode/api/info" -H "x-api-key: $API_KEY"
curl "$BASE/api/opencode/api/session" -H "x-api-key: $API_KEY"
```

---

## Cara Pakai

### 1) Jalankan OpenCode di perangkatmu (PRIMARY)

```bash
bash scripts/local-serve.sh --port 4096
```

Script ini meng-install OpenCode 2 (jika belum ada), membuat password acak di `.opencode-password`, lalu menjalankan:

```bash
opencode serve --hostname 0.0.0.0 --port 4096
```

> Buka `opencode` sekali dan jalankan `/connect` untuk menghubungkan provider (Anthropic/OpenAI/dll), atau set API key lewat environment (`ANTHROPIC_API_KEY`, dll). OpenCode membaca key dari environment maupun file kredensial.

**Agar bisa diakses Vercel dari internet**, buka tunnel dari terminal lain:

```bash
# pilih salah satu
cloudflared tunnel --url http://127.0.0.1:4096
ngrok http 4096
```

Lalu pakai URL tunnel sebagai `OPENCODE_BASE_URL` di Vercel.

### 2) (Opsional) Jalankan OpenCode di cloud sebagai FALLBACK

Untuk saat perangkatmu limit/mati, deploy Docker ini ke Railway/Fly/VPS:

```bash
cd docker
cp ../.env.example .env   # isi OPENCODE_SERVER_PASSWORD + API key provider
docker compose up -d --build
```

Atau deploy `docker/Dockerfile` langsung dari dashboard Railway/Fly. Hasilnya: `https://opencode-xxx.up.railway.app` → isi sebagai `OPENCODE_FALLBACK_URL` di Vercel.

### 3) Deploy gateway ke Vercel

1. Push repo ini ke GitHub.
2. Di [vercel.com](https://vercel.com) → **Add New → Project** → import repo.
3. **Settings → Environment Variables**, tambahkan (lihat `.env.example`):

   | Variable | Contoh | Keterangan |
   |----------|--------|------------|
   | `API_KEY` | `kunci-rahasia` | Kunci untuk memanggil gateway |
   | `OPENCODE_BASE_URL` | `https://xxx.trycloudflare.com` | Perangkatmu (via tunnel) atau cloud utama |
   | `OPENCODE_FALLBACK_URL` | `https://opencode-xxx.up.railway.app` | Cloud fallback (opsional) |
   | `OPENCODE_SERVER_USERNAME` | `opencode` | Username `opencode serve` |
   | `OPENCODE_SERVER_PASSWORD` | `password-serve` | Password `opencode serve` |
   | `UPSTREAM_TIMEOUT_MS` | `280000` | Timeout per upstream (ms) |

4. Deploy. Gateway-mu live di `https://<project>.vercel.app`.

> Tanpa dependensi npm — murni Node.js built-in (`fetch`), jadi build Vercel instan dan tidak ada risiko versi.

### 4) Panggil dari perangkatmu

```bash
export BASE="https://<project>.vercel.app"
export API_KEY="kunci-rahasia"

# Health
curl -s "$BASE/api/health" | python3 -m json.tool

# Chat
curl -s -X POST "$BASE/api/chat" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $API_KEY" \
  -d '{"prompt":"Jelaskan apa itu OpenCode dalam 2 kalimat."}' | python3 -m json.tool
```

Atau pakai client bawaan (otomatis coba lokal dulu, lalu Vercel):

```bash
export LOCAL_URL="http://127.0.0.1:3000"   # gateway lokal (node server.js)
export VERCEL_URL="https://<project>.vercel.app"
export API_KEY="kunci-rahasia"
bash scripts/client.sh "Jelaskan apa itu OpenCode"          # auto fallback
bash scripts/client.sh "prompt" --vercel                     # paksa Vercel
node examples/client.mjs "prompt kamu"
```

**Gateway lokal tanpa Vercel:**

```bash
node server.js   # http://0.0.0.0:3000 — endpoint identik dengan di Vercel
```

---

## Mode one-shot (opsional)

Kalau benar-benar ingin binary OpenCode ikut ter-deploy di Vercel, tersedia script `scripts/download-opencode.sh` yang mengunduh binary ke `./bin/opencode` (bundle ~50–100MB, masih di bawah batas 250MB). Mode ini menjalankan `opencode run --format json` per request — cocok untuk prompt sekali jalan, tapi **tidak** untuk sesi persisten/SSE, dan cold-start-nya berat. Mode default `MODE=proxy` (server persisten di luar Vercel) tetap yang direkomendasikan.

---

## Keamanan

- **Selalu set `API_KEY`** di Vercel dan jangan pernah commit `.env` (sudah di-`.gitignore`).
- **Selalu set `OPENCODE_SERVER_PASSWORD`** — tanpa password, `opencode serve` terbuka tanpa auth.
- Jangan expose `opencode serve` langsung ke internet tanpa tunnel ber-auth / firewall. Biarkan Vercel gateway yang jadi pintu depan.
- Rotasi kunci secara berkala; simpan password lokal di `.opencode-password` (chmod 600).

## Troubleshooting

| Gejala | Penyebab & solusi |
|--------|-------------------|
| `401 unauthorized` | `x-api-key` salah/hilang. Samakan dengan `API_KEY` di Vercel. |
| `503 no_upstream` | `OPENCODE_BASE_URL` belum diset / salah URL. Cek `GET /api/health`. |
| `502 upstream_error` | Semua upstream down/timeout. Pastikan `opencode serve` jalan + tunnel aktif. |
| `504` dari Vercel | Prompt terlalu lama (>300s). Pecah prompt, atau pakai `prompt_async` via proxy. |
| `anyReachable: false` | Cek username/password serve + apakah tunnel masih hidup. |

## Struktur repo

```
api/            Handler Vercel (health, chat, proxy)
lib/            auth, upstream+fallback, router chat v1/v2
scripts/        local-serve, download-opencode, client CLI
docker/         Dockerfile + compose untuk host cloud
examples/       client.mjs, curl.sh
test/           unit test (mock upstream + fallback)
server.js       gateway lokal tanpa Vercel
vercel.json     rewrite proxy + maxDuration 300s
```

## Lisensi

MIT — bebas dipakai dan dimodifikasi.
