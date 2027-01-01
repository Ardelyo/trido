# AI bawaan Trido (Gemini di Vertex AI)

Pengunjung situs tidak perlu kunci apa pun. Biayanya ditanggung penerbit, dengan batas harian.

## Model yang boleh dipilih

Pilih di **Pengaturan → Asisten AI**. "Otomatis" memakai model hemat untuk perintah dan model seimbang untuk menyusun pelajaran. Harga daftar Google, USD per 1 juta token, lokasi `global`, dicek 1 Januari 2027. Kolom "Panggilan" adalah perkiraan berapa panggilan model yang muat dalam jatah harian satu pengunjung (US$0,25) bila satu panggilan memakai 6.000 token masuk dan 800 keluar. Satu permintaan guru biasanya beberapa panggilan, dan token berpikir ikut dihitung sebagai keluaran.

| Model | Tingkat | Masuk | Keluar | Panggilan | Catatan |
|---|---|---|---|---|---|
| `gemini-3.5-flash-lite` | Hemat | 0.3 | 2.5 | ±65 | Bawaan untuk perintah |
| `gemini-3.1-flash-lite` | Hemat | 0.25 | 1.5 | ±92 |  |
| `gemini-2.5-flash-lite` | Hemat | 0.1 | 0.4 | ±271 | Generasi lama; Google sudah mengumumkan penghentiannya |
| `gemini-2.5-flash` | Hemat | 0.3 | 2.5 | ±65 | Generasi lama; Google sudah mengumumkan penghentiannya |
| `gemini-3-flash-preview` | Hemat | 0.5 | 3 | ±46 | Pratinjau; harga keluaran diperkirakan |
| `gemini-3.8-flash` | Seimbang | 1.5 | 7.5 | ±16 | Bawaan untuk menyusun pelajaran dan soal |
| `gemini-4-hydrogen` | Seimbang | 1.5 | 7.5 | ±16 |  |
| `gemini-helium` | Seimbang | 1.5 | 7.5 | ±16 |  |
| `gemini-3.5-flash` | Seimbang | 1.5 | 9 | ±15 |  |
| `gemini-3.7-flash` | Seimbang | 1.5 | 7.5 | ±16 | Dimatikan Google 2027-01-28 |
| `gemini-3.6-flash` | Seimbang | 1.5 | 7.5 | ±16 | Dimatikan Google 2027-01-28 |
| `gemini-2.5-pro` | Seimbang | 1.25 | 10 | ±16 | Generasi lama; Google sudah mengumumkan penghentiannya |
| `gemini-4-neon` | Paling pintar | 3 | 15 | ±8 |  |
| `gemini-4-argon` | Paling pintar | 4 | 20 | ±6 |  |
| `gemini-4-carbon` | Paling pintar | 4 | 20 | ±6 |  |
| `gemini-3.1-pro-preview` | Paling pintar | 2 | 12 | ±11 | Pratinjau |

Model gambar, suara (TTS), transkripsi, live, embedding, dan video di proyek Google Cloud tidak dipakai lewat jalur ini.

## Batasan

| Batas | Nilai | Variabel |
|---|---|---|
| Seluruh situs per hari (UTC) | US$2 | `AGENT_DAILY_USD` |
| Satu pengunjung per hari | seperdelapannya (US$0,25) | `AGENT_CLIENT_DAILY_USD` |
| Panggilan per pengunjung per menit | 20 (per instans server) | `AGENT_RATE_PER_MIN` |
| Keluaran per panggilan, termasuk berpikir | 8.192 token | `AGENT_MAX_TOKENS` |
| Ukuran permintaan | 300.000 karakter, 80 pesan, 40 alat | tetap |
| Matikan | `AGENT_GATEWAY=off` | |

Sebelum memanggil model, server menahan biaya terburuknya dari penghitung di Firestore, lalu mengembalikan sisanya setelah tahu pemakaian sebenarnya. Kalau penghitung tidak bisa dihubungi, tidak ada panggilan. Pengunjung dikenali dari alamat IP, jadi satu sekolah di balik satu IP berbagi satu jatah.

## Menyiapkan server

Lokal: `gcloud auth application-default login`, lalu isi `VERTEX_PROJECT_ID` di `.env`.

Vercel, tanpa file kunci (Workload Identity Federation):

1. Buat service account dengan peran `roles/aiplatform.user` dan `roles/datastore.user` (dibatasi ke database penghitung).
2. Buat database Firestore (mode native) untuk penghitung, dengan TTL pada kolom `expireAt` di koleksi `usage`.
3. Buat workload identity pool dan penyedia OIDC dengan issuer `https://oidc.vercel.com/<tim>` dan audience `https://vercel.com/<tim>`; batasi `sub` ke proyek Anda.
4. Beri `roles/iam.workloadIdentityUser` kepada subjek `owner:<tim>:project:<proyek>:environment:production` (dan `preview`).
5. Isi di Vercel: `VERTEX_PROJECT_ID`, `GCP_WORKLOAD_PROVIDER`, `GCP_SERVICE_ACCOUNT`, `AGENT_BUDGET_DB`.

Pasang juga anggaran dengan notifikasi di Google Cloud Billing: ia memberi tahu, tetapi tidak menghentikan pemakaian.
