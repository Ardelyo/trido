# Privasi Trido

Diperbarui 1 Januari 2027. Ini penjelasan teknis tentang data apa yang ke mana, bukan nasihat hukum.

## Yang disimpan di perangkat Anda

Papan, riwayat obrolan, daftar kelas, presensi, skor, dan kunci AI pribadi disimpan di browser pada perangkat itu. Hapus semuanya lewat **Pengaturan → Hapus data di perangkat ini**. Di komputer bersama, lakukan itu setelah mengajar.

## Yang keluar dari perangkat

| Kapan | Dikirim | Ke mana |
|---|---|---|
| Anda meminta sesuatu kepada AI bawaan | Permintaan Anda, percakapan terakhir, dan isi papan yang relevan | Server Trido (Vercel), lalu Google Vertex AI (Gemini) |
| Anda memakai kunci AI sendiri | Sama seperti di atas | Penyedia yang Anda pilih |
| Anda memakai suara | Rekaman ucapan | Layanan pengenal suara milik pembuat browser (Chrome: Google). Browser tanpa layanan itu mengirim rekaman ke server Trido |
| Asisten mencari sumber | Kata pencarian | Wikipedia dan Wikimedia |

Presensi dikirim ke AI hanya sebagai **jumlah** hadir, izin, sakit, dan alpa, tanpa nama. Nama yang Anda ucapkan atau ketik sendiri dalam permintaan, atau yang Anda tulis di catatan papan, ikut terkirim. Jangan menaruh data pribadi siswa di sana.

## Di server

Server Trido tidak menyimpan isi permintaan. Untuk membatasi biaya, ia menyimpan penghitung pemakaian harian per pengunjung dengan nama acak yang dibuat dari alamat IP dan tanggal (bukan alamat IP itu sendiri). Penghitung dihapus otomatis setelah beberapa hari. Vercel dan Google mencatat log teknis menurut kebijakan mereka.

## Data anak

Sekolah yang memakai Trido bertanggung jawab atas persetujuan orang tua bila memasukkan data siswa (UU 27/2022 dan peraturan turunannya). Cara paling aman: pakai nama panggilan atau nomor absen.
