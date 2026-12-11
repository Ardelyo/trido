# Artefak Tahap 0 dan 1: Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Simulasi buatan AI tidak bisa menjangkau jaringan atau mati diam-diam; semua kuis memakai satu mesin yang bisa menjelaskan jawaban.

**Architecture:** Satu pembuat dokumen (`services/appDocument.ts`) membungkus aplikasi dalam dua iframe bersandbox dengan CSP. Satu model data (`services/quiz.ts`) membaca semua bentuk konfigurasi lama, satu komponen (`QuizPlayer`) menggambarnya, dan ekspor memakai model yang sama.

**Tech Stack:** React 19, TypeScript, zustand, motion, vitest, puppeteer (verifikasi sandbox).

**Spec:** `docs/superpowers/specs/2026-12-11-artifact-system-design.md`

## Global Constraints

- CSP aplikasi: `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'`.
- `sandbox="allow-scripts allow-forms"`, tidak pernah `allow-same-origin`.
- Prompt agen depan tetap ≤ 16.000 karakter (`CALL_BUDGET`; sekarang 15.589).
- Nama tipe widget `QUIZ_*` tidak berubah; papan lama harus tetap terbuka.
- Kunci jawaban tidak pernah diisi diam-diam.
- Tombol dari `components/ui/Button`; angka design audit tidak boleh naik.
- Tidak ada panggilan ke model atau layanan berbayar selama pengerjaan.

## Penyimpangan dari spec

- Penjelasan per pilihan disimpan sebagai `why: string[]` sejajar `options` (bukan objek per pilihan), supaya konfigurasi lama, edit suara, dan ekspor tetap jalan.
- `level` dan `concept` ditunda ke tahap 4.
- CSP ditambah `'unsafe-eval'` (kalkulator sering memakai `eval`; jaringan tetap tertutup) dan iframe dua lapis (menutup celah `location.href`).

## Review Focus

1. Papan lama dengan konfigurasi kuis bentuk lama atau tanpa kunci: terbuka, dan tidak menilai bila kunci tidak ada.
2. Soal diubah (suara/AI) setelah dijawab: jawaban lama tidak menempel ke soal baru.
3. Teks biasa berisi "WebSocket" atau variabel bernama `location`: tidak ditolak.
4. Aplikasi yang memakai `eval`: tetap jalan.
5. Konfigurasi `progress` rusak atau dari versi lain: diabaikan, bukan crash.

---

## Tahap 0 (branch `feat/artifact-phase0`)

### Task 1: Dokumen aplikasi yang terkurung

**Files:** Create `services/appDocument.ts`, `tests/appDocument.test.ts`, `scripts/verify_app_sandbox.ts`

**Produces:** `APP_CSP: string`; `buildAppDocument(app: {title?; html?; css?; js?}): string`; `APP_ERROR_MESSAGE = 'trido-app-error'` (dokumen mengirim `{type, message}` ke `window.top`).

- [ ] Tes: hasil memuat CSP di lapisan luar dan dalam; tidak memuat `cdn.` atau `https://`; `</script>` di `js` tidak memutus skrip; judul di-escape.
- [ ] Implementasi: dokumen dalam berisi CSP, gaya dasar kelas (tombol ≥44px, beberapa utilitas), skrip penangkap error di `<head>`, lalu `html`, `css`, `js` tanpa `try {}`. Dokumen luar berisi CSP yang sama dan `<iframe srcdoc>`.
- [ ] `scripts/verify_app_sandbox.ts`: server canary lokal; jalankan tiap bypass dari tabel 2.1 di Chromium headless; lulus bila canary menerima 0 permintaan, `eval` jalan, dan error sintaks terkirim sebagai pesan.
- [ ] Commit.

### Task 2: Pemeriksaan sebelum aplikasi dipasang

**Files:** Modify `services/boardValidation.ts`, `tests/boardValidation.test.ts`, `hooks/useGeminiBrain.ts`, `server/aiTools.ts`, `api/ai/generate.ts`, `api/ai/tool-content.ts`

- [ ] Tes tabel: semua baris 2.1 ditolak (termasuk sintaks salah, `field` menunjuk `js` atau `html`); "Apa itu WebSocket?" dan `const location = 'sawah'` lolos.
- [ ] Implementasi: pola jangkauan jaringan dipersempit ke pemakaian nyata; cek sintaks dengan `new Function` (hanya `SyntaxError` yang menolak; skrip `type="module"` atau data dilewati).
- [ ] Jalur server (`add_interactive_app`, `add_component` bertipe aplikasi) memakai `checkInteractiveApp`; yang ditolak tidak dipasang dan guru diberi tahu.
- [ ] Deskripsi alat jalur server: tanpa Tailwind, tanpa pustaka, tanpa jaringan.
- [ ] Commit.

### Task 3: Bingkai aplikasi untuk kelas

**Files:** Rewrite `components/AppBuilderTool.tsx`; modify `utils/smartExport.ts` (`exportInteractiveAppAsHtml`); create `tests/appTool.test.tsx`

- [ ] Tes: ada tombol "Ulangi" dan "Lihat kode"; pesan error dari iframe-nya memunculkan "Aplikasi ini bermasalah" dan tombol "Minta Trido memperbaiki" yang mengisi kotak chat dengan judul dan pesan error; pesan dari sumber lain diabaikan.
- [ ] Implementasi; ekspor memakai `buildAppDocument`.
- [ ] Commit.

### Task 4: Dua kebohongan kecil di kuis

**Files:** `components/quiz/QuizEssay.tsx`, `QuizMultipleChoice.tsx`, `QuizTrueFalse.tsx`

- [ ] "Terkirim" menjadi "Selesai ditulis. Tidak dikirim ke mana pun."; tanpa pilihan atau kunci bawaan. (Komponen ini diganti di tahap 1.)
- [ ] `npm run check`, `npx vitest run`, `npm run agentic:test`, push, PR berbasis `feat/landing-v2`.

---

## Tahap 1 (branch `feat/quiz-engine`, di atas tahap 0)

### Task 5: Model soal

**Files:** Create `services/quiz.ts`, `tests/quiz.test.ts`

**Produces:**

```ts
type QuizItem =
  | { kind: 'choice'; question: string; options: string[]; correct: number | null; why: string[]; hint: string; explanation: string }
  | { kind: 'match'; question: string; pairs: { left: string; right: string }[]; hint: string; explanation: string }
  | { kind: 'open'; question: string; placeholder: string; sample: string; hint: string };
readQuiz(componentType: string, config: unknown): QuizItem[]
itemKey(item: QuizItem): string            // berubah bila soal, pilihan, atau kunci berubah
shuffled<T>(list: T[], seed: string): T[]  // Fisher–Yates, stabil per seed
```

- [ ] Tes: lima bentuk lama; alias `correct`/`rightAnswerIndex`/`answerIndex`; `questions[0]` bersarang; benar/salah menjadi pilihan `Benar`/`Salah`; tanpa kunci → `correct: null`; konfigurasi sampah → `[]`.
- [ ] Implementasi, commit.

### Task 6: Satu pemutar kuis

**Files:** Create `components/quiz/QuizPlayer.tsx`, `tests/quizPlayer.test.tsx`; delete lima komponen lama dan `tests/quizAppRender.test.tsx`; modify `components/DomOverlay.tsx`

**Consumes:** Task 5. **Produces:** `<QuizPlayer componentType config onProgress={(progress) => void} />`, progres di `config.progress[itemKey]`.

- [ ] Tes: satu soal per layar; salah → "Belum tepat" + `why` + boleh coba lagi; benar → "Benar" + penjelasan; "Petunjuk" dan "Tampilkan jawaban"; hasil akhir menghitung percobaan pertama; tanpa kunci → tidak menilai; progres tersimpan dan dipulihkan; progres rusak diabaikan; menjodohkan dan esai.
- [ ] Implementasi; `DomOverlay` menyimpan progres lewat `updateDomElement` + `touchBoard`.
- [ ] Commit.

### Task 7: Agen mengirim penjelasan

**Files:** `services/boardValidation.ts`, `services/agenticBoard.ts`, `public/site-actions.js`, `public/trido_classroom.hocon` (+ `npm run agentic:build`), `server/aiTools.ts`, `components/QuizTool.tsx`, `utils/boardEdit.ts`, tes terkait

- [ ] Tes: `checkQuestions` menolak soal tanpa `explanation` (menyebut nomor soal), mempertahankan `hint` dan `why`; benar/salah butuh `explanation`; menghapus/menambah pilihan ikut menggeser `why`.
- [ ] Skema `add_quiz` dan `add_lesson`: `explanation` (wajib), `hint`, `why`; instruksi `assessment_designer` dan `lesson_designer` memintanya.
- [ ] `npm run agentic:test`: lulus dan tetap ≤ 16.000.
- [ ] Commit.

### Task 8: Ekspor memakai model yang sama

**Files:** `utils/smartExport.ts` (lembar cetak, GIFT, CSV), `tests/uiSmartExport.test.ts`

- [ ] Tes: kuis banyak soal mengekspor semua soal; soal tanpa kunci tidak diberi kunci 1.
- [ ] Implementasi, `npm run check`, `npx vitest run`, design audit, push, PR berbasis `feat/artifact-phase0`.
