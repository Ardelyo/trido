# Menyalakan AI Claude di Trido

Kunci Claude hanya ditaruh di server (Vercel atau `.env` di laptop). Jangan taruh di repo, jangan
beri awalan `VITE_` (kunci akan ikut terkirim ke browser), dan jangan pakai token login langganan
Claude sebagai kunci.

## Siapkan kunci

1. Di claude.ai: Settings > Billing > API credits > Link organization.
2. Buat kunci di https://platform.claude.com/settings/keys.
3. Biarkan auto reload mati. Saldo yang habis adalah batas biaya yang pasti.

## Situs (trido.vercel.app)

1. Vercel > trido > Settings > Environment Variables: tambah `ANTHROPIC_API_KEY`, environment
   Production, Sensitive aktif.
2. Pastikan `AGENT_GATEWAY` tidak bernilai `off`.
3. Deployments > deployment production terbaru > Redeploy.

## Laptop

1. Buat file `.env` di folder proyek berisi satu baris: `ANTHROPIC_API_KEY=kunci-anda`.
   File ini diabaikan git.
2. `npm run dev`, lalu buka alamat yang tercetak.

## Cek

1. `/api/agent/v1/status` harus menjawab `{"available":true}`. Ini hanya memastikan kunci
   terpasang, tidak memanggil Claude.
2. Di aplikasi: Pengaturan > Asisten AI > "AI yang dipakai" > **AI Trido (tanpa kunci)**, lalu
   kirim satu perintah pendek.

## Kalau gagal

| Status | Artinya |
| --- | --- |
| `disabled` | `AGENT_GATEWAY=off` masih terpasang. |
| `not_configured` | Kunci belum terbaca. Di Vercel, redeploy dulu. |
| `paused` | Kunci ditolak atau saldo habis. Server berhenti memanggil selama 10 menit. |

Kalau Claude menolak request (400 atau 404), alasannya ada di log server (Vercel > trido > Logs)
pada baris `[agent-gateway] upstream error`, kolom `detail`.

Batas bawaan: 20 panggilan per menit dan 100 per hari per pengguna, 300 per hari untuk semua.
Satu permintaan guru bisa memakai beberapa panggilan.
