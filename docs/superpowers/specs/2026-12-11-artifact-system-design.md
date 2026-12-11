# Sistem artefak belajar Trido: review dan usulan

Status: **tahap 0 dan 1 disetujui pemilik pada 2026-12-11.** Tahap 2 sampai 4 masih usulan.
Tanggal: 2026-12-11. Basis: `main` setelah PR #28 (agen bisa membuat aplikasi interaktif).

## 1. Tujuan

Materi dan kuis yang dibuat Trido harus **interaktif, visual, menyesuaikan diri, dan mudah dipahami**,
dipakai di satu layar kelas, oleh guru yang sedang berdiri dan tidak sempat memperbaiki kode.

Ukuran berhasil:

- Artefak yang tampil di kelas tidak pernah kosong atau rusak.
- Setiap kuis bisa menjawab "kenapa jawabannya itu".
- Hasil latihan sampai ke Ringkasan pelajaran.
- Menambah jenis artefak baru cukup di satu tempat.

Bukan tujuan: akun siswa, LMS, penilaian rapor, memanggil AI saat guru sedang mengajar.

## 2. Review PR #28 dan widget yang ada

Yang sudah baik: iframe disandbox tanpa `allow-same-origin`, ukuran kode dibatasi 40.000 karakter,
penolakan dikembalikan dengan alasan sehingga agen bisa mencoba lagi, ada tes.

### 2.1 Harus diperbaiki dulu

Dicoba langsung ke `checkInteractiveApp` (tanpa memanggil AI):

| Masukan | Hasil sekarang |
|---|---|
| `new Image().src = 'https://…'` | lolos |
| `<img src="https://…">`, CSS `url('https://…')` | lolos |
| `fetch.call(window, 'https://…')` | lolos |
| `location.href = 'https://…'` | lolos |
| JavaScript salah sintaks | lolos, lalu kontrolnya mati di kelas |
| Teks biasa "Apa itu WebSocket?" di dalam skrip | **ditolak** (salah tangkap) |

Penyebab: daftar kata terlarang (`services/boardValidation.ts:91`) tidak bisa menutup semua jalan.

1. **Tutup jaringan di browser, bukan dengan regex.** Tambahkan CSP di `srcDoc`:
   `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'`.
   Sisa celah: iframe masih bisa memindahkan dirinya sendiri (`location.href`); CSP tidak
   mencegah itu, jadi pengecekan kata untuk navigasi tetap berguna.
2. **Buang Tailwind CDN** (`components/AppBuilderTool.tsx:29`, `utils/smartExport.ts`). Sekarang
   setiap aplikasi memuat skrip dari internet: tidak jalan offline dan bertentangan dengan aturan
   "self-contained". Dampak: aplikasi lama yang memakai kelas Tailwind kehilangan gaya, jadi
   gantikan dengan satu stylesheet kelas kecil yang disisipkan langsung, dan ubah deskripsi alat di
   `server/aiTools.ts` / `api/ai/generate.ts`.
3. **Cek sintaks sebelum ditaruh** (parse `js` dengan `new Function`, tanpa menjalankannya; untuk
   `<script>` di dalam `html` juga), supaya agen bisa memperbaiki sendiri.
4. **Error saat berjalan tidak sampai ke siapa pun.** Kirim lewat `postMessage` dari iframe, lalu
   tampilkan "Simulasi ini bermasalah. Minta Trido memperbaikinya".
5. **Jalur server melewati pemeriksaan** (`hooks/useGeminiBrain.ts:1181` menaruh widget tanpa
   `checkInteractiveApp`).
6. **`try { … }` membungkus skrip** (`AppBuilderTool.tsx:38`): fungsi `const`/`let` jadi tidak
   terlihat oleh `onclick="…"`. Pakai `window.onerror` di skrip terpisah.

### 2.2 Pengalaman di kelas

- Bingkai aplikasi mirip editor kode: tab PREVIEW/CODE, "Virtual Environment V1.2", "APP_READY:",
  tombol 12–14 px. Di kelas cukup judul, "Ulangi", dan "Perbesar"; kode disembunyikan di menu guru.
- Interaksi hanya ada di memori iframe dan komponen kuis; tidak disimpan ke papan.

### 2.3 Kuis

- Lima komponen terpisah dengan gaya dan perilaku berbeda.
- Kuis buatan agen **tidak bisa membawa penjelasan**: skema `add_quiz` hanya `question`, `options`,
  `correctIndex`, dan `checkQuestions` membuang field lain.
- `QuizEssay` menampilkan "Terkirim" padahal jawaban tidak dikirim ke mana pun.
- `QuizMultipleChoice` diam-diam memakai pilihan "Pilihan A–D" dan kunci pertama bila data kosong.
- `QuizDragMatch` sebenarnya ketuk, bukan seret; benar/salah hanya dibedakan warna.

## 3. Tiga pendekatan

| | A. Perkuat HTML bebas | B. Galeri templat | C. Hibrida bertipe (**disarankan**) |
|---|---|---|---|
| Cara | Agen tetap menulis HTML/JS; kita amankan dan rapikan bingkainya | Kita bangun simulasi jadi; agen hanya mengisi angka dan teks | Agen mengisi **data** per jenis; React yang menggambar. HTML bebas hanya untuk yang tidak tertampung |
| Kelebihan | Paling murah, cakupan topik tak terbatas | Paling rapi dan andal | Andal untuk kasus umum, tetap fleksibel, bisa dibaca ulang oleh agen |
| Kekurangan | Kualitas tidak bisa dijamin; sulit adaptif atau dirangkum | Cakupan sempit; tiap topik kerja manual | Perlu membangun skema dan renderer dulu |

Alasan memilih C: "menyesuaikan diri" dan "masuk Ringkasan" butuh data yang terstruktur, yang tidak
bisa diambil dari HTML bebas. Model kecil juga jauh lebih jarang gagal mengisi data daripada menulis
program. Langkah pertama A (bagian 2.1) tetap dikerjakan karena HTML bebas tetap ada.

## 4. Rancangan C

### 4.1 Enam keluarga, menurut tujuan belajar

| Keluarga | Guru ingin murid… | Jenis |
|---|---|---|
| Pahami | mengerti sebuah gagasan | kartu bertahap (buka satu per satu), contoh terkerjakan |
| Lihat | melihat hubungan | peta konsep, siklus/alur, linimasa, tabel banding, gambar berlabel |
| Coba | menemukan sendiri | penjelajah parameter (geser variabel, lihat angka dan grafik) |
| Latih | menguji diri | satu mesin soal: pilihan ganda, benar/salah, menjodohkan, urutkan, kelompokkan, isian angka, kartu bolak-balik |
| Refleksi | menyadari yang belum paham | tiket keluar, skala keyakinan |
| Bebas | apa pun di luar lima di atas | aplikasi HTML disandbox |

Peta markmap, Mermaid, dan grafik yang sudah ada menjadi renderer di keluarga "Lihat" dan "Coba".

### 4.2 Satu amplop, satu registri

```ts
interface Artifact<P> {
  kind: string;            // 'quiz' | 'concept_map' | 'explorer' | …
  version: 1;              // supaya papan lama tetap bisa dibuka
  title: string;
  goal: string;            // satu kalimat: "Murid bisa …"
  level: 'dasar' | 'inti' | 'tantangan';
  describe: string;        // uraian teks, untuk dibacakan dan untuk dibaca agen
  sources: Source[];
  payload: P;              // khusus per jenis
}

defineArtifact({ kind, check, Renderer, summarize, exportHtml, size });
```

`defineArtifact` menggantikan pengetahuan yang sekarang tersebar di `switch` pada
`components/DomOverlay.tsx`, `services/componentPayload.ts`, `services/boardValidation.ts`, dan
`public/site-actions.js`. `check` mengembalikan alasan yang bisa diperbaiki agen, seperti sekarang.

### 4.3 Soal

```json
{
  "type": "choice",
  "question": "Uap air yang berubah menjadi titik air disebut …",
  "options": [
    { "text": "Pengembunan", "correct": true },
    { "text": "Penguapan", "misconception": "Terbalik: penguapan mengubah air menjadi uap." },
    { "text": "Peresapan", "misconception": "Peresapan terjadi saat air masuk ke tanah." }
  ],
  "hint": "Pikirkan titik air di luar gelas es.",
  "explanation": "Uap yang mendingin berkumpul menjadi titik air.",
  "level": "inti",
  "concept": "pengembunan"
}
```

### 4.4 Penjelajah parameter

Pola **tebak, coba, jelaskan**: murid menebak dulu, baru menggeser.

```json
{
  "predict": "Kalau tali diperpanjang, ayunannya makin cepat atau lambat?",
  "inputs": [{ "id": "L", "label": "Panjang tali", "unit": "m", "min": 0.5, "max": 3, "step": 0.1 }],
  "outputs": [{ "label": "Waktu satu ayunan", "unit": "detik", "expr": "2*pi*sqrt(L/9.8)" }],
  "view": "pendulum",
  "explain": "Tali lebih panjang, satu ayunan lebih lama."
}
```

`expr` dihitung oleh parser kecil milik kita (angka, variabel, operator, fungsi matematika), tanpa
`eval`. `view` dipilih dari sedikit gambar bawaan: angka besar, batang, grafik garis, bandul. Gambar
baru ditambah hanya bila topiknya sering diminta.

### 4.5 Cangkang bersama

Semua artefak mendapat hal yang sama tanpa ditulis ulang:

- judul dan tujuan belajar,
- tangga bantuan: petunjuk, lalu penjelasan, lalu jawaban (jawaban atas keputusan guru),
- "Bacakan" (memakai `describe`),
- "Ulangi" dan "Perbesar",
- ukuran sentuh 56 px di Mode Kelas; benar/salah selalu pakai ikon dan kata, bukan warna saja,
- keadaan tersimpan di elemen papan, ikut tersimpan dan terekspor.

### 4.6 Menyesuaikan diri tanpa akun siswa

Asumsi: satu layar, dijawab bersama sekelas.

- Soal dibuat sekaligus dengan tiga tingkat per konsep **saat menyiapkan**, sehingga guru bisa
  memeriksanya dan tidak ada panggilan AI saat mengajar.
- Aturan sederhana dan terlihat: salah, tampilkan miskonsepsi dan petunjuk lalu beri versi dasar;
  dua kali benar berturut-turut, tawarkan tantangan. Guru selalu bisa melompati.
- Sakelar guru: bahasa sederhana, huruf besar, bacakan otomatis, tanpa batas waktu.
- Ringkasan pelajaran menerima: konsep yang sering salah di percobaan pertama, lalu menawarkan
  pembuka untuk pertemuan berikutnya.

### 4.7 Supaya mudah dipahami (diperiksa mesin)

Pemeriksaan di `check`: satu gagasan per kartu, jumlah kata per kalimat menurut kelas, paling banyak
empat pilihan untuk SD, setiap visual punya `describe`, setiap kunci jawaban punya `explanation`.

## 5. Tahapan

Tiap tahap satu PR, bisa dipakai sendiri.

| Tahap | Isi | Selesai bila |
|---|---|---|
| 0 | Perbaikan bagian 2.1, bingkai aplikasi untuk kelas, teks "Terkirim", kunci jawaban bawaan | tabel 2.1 menjadi tes dan semuanya ditolak atau terblokir |
| 1 | Satu mesin soal + skema `add_quiz` baru (penjelasan, petunjuk, miskonsepsi) | lima komponen lama diganti, papan lama tetap terbuka |
| 2 | Registri artefak + keluarga "Lihat" + cangkang bersama | jenis baru cukup satu file |
| 3 | Penjelajah parameter | bandul, grafik fungsi, dan satu topik IPA lain jalan tanpa HTML bebas |
| 4 | Jalur tingkat dan hasil ke Ringkasan | Ringkasan menyebut konsep yang sering salah |

Semua tes di atas berjalan tanpa model. Uji dengan model sungguhan (apakah agen mengisi skema dengan
benar) perlu persetujuan jumlah panggilan lebih dulu, di proyek yang tidak dipakai aplikasi live.

## 6. Yang perlu diputuskan pemilik

1. Setuju pendekatan C, dan mulai dari tahap 0 lalu 1?
2. Murid akan menjawab dari perangkat sendiri suatu saat? Bila ya, bagian 4.6 berubah banyak.
3. Mapel dan jenjang yang didahulukan untuk penjelajah parameter.
