/* Trido prototype: the whole teacher flow in one page.
 * 1 Mulai (what to teach) → 2 Siapkan (direction C: outline, page, notes, docked Asisten)
 * → 3 Mengajar (direction B: full board, split dock for both hands) → 4 Ringkasan.
 * The AI is simulated with fixed content and timers; nothing leaves the browser. */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');

// ── Icons (stroke, 24 grid) ─────────────────────────────────────────────────
const P = {
  logo: '<path d="M7 4.5v15l4.2-4.1 2.9 5.1 2.4-1.3-2.9-5H19L7 4.5Z" fill="#fff" stroke="none"/>',
  pen: '<path d="M4 20l4-1 11-11-3-3L5 16z"/>',
  hl: '<path d="M8 14l7-7 3 3-7 7zM8 14l-3 5h5l1-2"/>',
  erase: '<path d="M7 20h11M5 15l8-8 5 5-6 6H8z"/>',
  hand: '<path d="M7 11V6a1.5 1.5 0 013 0v4M10 10V4.5a1.5 1.5 0 013 0V10M13 10V5.5a1.5 1.5 0 013 0V11M16 11V8a1.5 1.5 0 013 0v6a7 7 0 01-7 7h-1a6 6 0 01-5-2.7L4 15a1.5 1.5 0 012.4-1.8L8 15"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3"/>',
  redo: '<path d="M15 14l5-5-5-5M20 9H9a5 5 0 000 10h3"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  ear: '<path d="M6 9a6 6 0 1112 0c0 3-2 4-3 5.5s-1 4.5-4 4.5M9 9a3 3 0 016 0"/>',
  left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  check: '<path d="M5 12l4 4 10-10"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17h.01"/>',
  notes: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
  pages: '<rect x="4" y="3" width="12" height="15" rx="2"/><path d="M8 21h10a2 2 0 002-2V7"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 7M21.5 20a6.5 6.5 0 00-4-6"/>',
  blank: '<rect x="4" y="4" width="16" height="16" rx="3"/>',
  wand: '<path d="M4 20L15 9M14 4v3M18 6l-2 2M20 10h-3M17 3l1 1"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  circle: '<ellipse cx="12" cy="12" rx="9" ry="6"/>',
  exit: '<path d="M8 3H5a2 2 0 00-2 2v3M16 3h3a2 2 0 012 2v3M8 21H5a2 2 0 01-2-2v-3M16 21h3a2 2 0 002-2v-3"/>',
  save: '<path d="M5 3h11l3 3v15H5zM8 3v6h8V3M8 21v-7h8v7"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 16l5-5 5 5 3-3 5 5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};
const ic = (name, size = 22, sw = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
const sparkle = (size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.2 6.3 6.3 2.2-6.3 2.2L12 19.5l-2.2-6.3L3.5 11l6.3-2.2z"/></svg>`;
const logo = (s = 40) => `<span class="logo" style="width:${s}px;height:${s}px">${ic('logo', s * 0.45)}</span>`;

// ── Lesson content (the simulated "agent team" output) ─────────────────────
const PHASES = { memahami: 'Memahami', mengaplikasi: 'Mengaplikasi', merefleksi: 'Merefleksi', kuis: 'Kuis' };
const NUM_BG = { memahami: 'background:#1550aa;color:#fff', mengaplikasi: 'background:#ffcc00', merefleksi: 'background:#0a1a3a;color:#fff', kuis: 'background:rgba(21,80,170,.12);color:#1550aa' };

function split(total) {
  const a = Math.round((total * 0.3) / 5) * 5, b = Math.round((total * 0.4) / 5) * 5;
  return [a, b, total - a - b];
}

function buildLesson(topic, grade, minutes) {
  const [m1, m2, m3] = split(minutes);
  const water = /air|hujan|awan/i.test(topic);
  const t = topic.trim() || 'Siklus Air';
  const T = t.charAt(0).toUpperCase() + t.slice(1);
  const sections = water ? [
    { phase: 'memahami', minutes: m1, title: 'Perjalanan setetes air', keyword: 'Penguapan',
      points: ['Matahari memanaskan air laut.', 'Penguapan: air berubah menjadi uap dan naik.', 'Uap mendingin, mengembun menjadi awan.', 'Awan berat, turun sebagai hujan.'],
      simple: ['Matahari bikin air panas.', 'Air jadi uap dan naik ke langit.', 'Uap jadi awan.', 'Awan turun jadi hujan.'],
      notes: 'Tanyakan dulu: “Ke mana perginya genangan air setelah panas?” Biarkan siswa menebak.', art: 'cycle', source: true },
    { phase: 'mengaplikasi', minutes: m2, title: 'Percobaan gelas dan es', keyword: 'tetesan',
      points: ['Tuang air hangat ke dalam gelas.', 'Tutup dengan piring berisi es batu.', 'Amati tetesan di bawah piring.', 'Ceritakan: dari mana air itu datang?'],
      simple: ['Isi gelas dengan air hangat.', 'Taruh piring berisi es di atasnya.', 'Lihat ada air menetes.', 'Kenapa ada air?'],
      notes: 'Siapkan lap. Bentuk kelompok 4 orang. Tetesan muncul setelah sekitar 3 menit.', art: 'glass', source: true },
    { phase: 'merefleksi', minutes: m3, title: 'Air di rumahku', keyword: 'menghemat',
      points: ['Dari mana air di rumahmu berasal?', 'Ke mana air itu pergi setelah dipakai?', 'Tulis satu cara menghemat air.'],
      simple: ['Air di rumah dari mana?', 'Setelah dipakai, ke mana?', 'Satu cara hemat air.'],
      notes: 'Minta 3 siswa membacakan jawabannya. Kaitkan dengan musim kemarau.', art: 'home', source: false },
  ] : [
    { phase: 'memahami', minutes: m1, title: `Mengenal ${t}`, keyword: t.split(' ')[0],
      points: [`Apa itu ${t}?`, `Contoh ${t} di sekitar kita.`, 'Tiga kata kunci yang perlu diingat.'],
      simple: [`${T} itu apa?`, 'Contohnya di sekitar kita.', 'Tiga kata penting.'],
      notes: 'Mulai dengan pertanyaan pemantik dari pengalaman siswa.', art: 'idea', source: true },
    { phase: 'mengaplikasi', minutes: m2, title: `Mencoba ${t}`, keyword: 'kelompok',
      points: ['Bentuk kelompok 4 orang.', 'Amati dan catat temuan kelompok.', 'Bandingkan hasil antar kelompok.'],
      simple: ['Buat kelompok.', 'Lihat dan tulis.', 'Bandingkan dengan teman.'],
      notes: 'Keliling ke tiap kelompok. Catat kelompok yang perlu bantuan.', art: 'idea', source: false },
    { phase: 'merefleksi', minutes: m3, title: `${T} dan aku`, keyword: 'belajar',
      points: ['Apa hal baru yang kamu pelajari?', 'Bagian mana yang masih membingungkan?', 'Tulis satu pertanyaan untuk pertemuan berikutnya.'],
      simple: ['Apa yang baru?', 'Apa yang belum jelas?', 'Satu pertanyaan.'],
      notes: 'Kumpulkan pertanyaan siswa untuk pembuka pertemuan berikutnya.', art: 'home', source: false },
  ];
  const quiz = water ? [
    { q: 'Air yang berubah menjadi uap disebut…', options: ['Penguapan', 'Pengembunan', 'Peresapan', 'Pembekuan'], answer: 0 },
    { q: 'Awan terbentuk karena uap air…', options: ['Memanas', 'Mengembun', 'Membeku', 'Meresap'], answer: 1 },
    { q: 'Apa sumber panas utama dalam siklus air?', options: ['Bulan', 'Angin', 'Matahari', 'Bumi'], answer: 2 },
  ] : [
    { q: `Manakah contoh ${t}?`, options: ['Contoh A', 'Contoh B', 'Contoh C', 'Contoh D'], answer: 0 },
    { q: `Kata kunci utama ${t} adalah…`, options: ['Kata 1', 'Kata 2', 'Kata 3', 'Kata 4'], answer: 1 },
  ];
  sections.forEach((s, i) => { s.id = 's' + (i + 1); s.checked = false; s.isSimple = false; });
  sections.push({ id: 'q', phase: 'kuis', minutes: 0, title: 'Cek pemahaman', questions: quiz, checked: false, notes: 'Biarkan siswa memilih dulu, baru tunjukkan jawaban.' });
  return { title: T, grade, minutes, sections };
}

// ── State ───────────────────────────────────────────────────────────────────
const S = {
  screen: 'mulai',
  form: { topic: 'Siklus air', grade: 'Kelas 5', minutes: 70 },
  lesson: null,
  shown: 0,            // sections revealed so far while the agents work
  current: 0,          // selected section index
  log: [], busy: false, aiUndo: [],
  // teaching
  tool: 'pen', color: '#0a1a3a', width: 5,
  pop: null,           // 'pens' | 'ask' | 'tools' | 'pages' | 'notes' | 'pick'
  marks: {}, strokes: {}, redo: {},
  quiz: { i: 0, picked: null, revealed: {} },
  timer: { left: 0, running: false, total: 0 },
  voice: { on: false, text: '' },
  extra: null,         // side card: { title, text }
  stats: { start: 0, visited: new Set(), reveals: 0, asks: 0 },
};

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove('show'), 2600);
}

const STEPS = ['Rencanakan', 'Siapkan', 'Mengajar', 'Ringkasan'];
const ORDER = { mulai: 0, siapkan: 1, mengajar: 2, ringkasan: 3 };
function stepper() {
  const now = ORDER[S.screen];
  return `<nav class="stepper" aria-label="Langkah">${STEPS.map((n, i) => `<div class="step ${i < now ? 'done' : i === now ? 'now' : ''}" ${i === now ? 'aria-current="step"' : ''}><span class="dot">${i < now ? ic('check', 14, 3) : i + 1}</span><span>${n}</span></div>`).join('')}</nav>`;
}

function go(screen) {
  S.screen = screen;
  S.pop = null;
  render();
  window.scrollTo(0, 0);
  const key = 'trido_proto_tour_' + screen;
  if (TOURS[screen] && !localStorage.getItem(key)) {
    localStorage.setItem(key, '1');
    setTimeout(() => startTour(screen), screen === 'siapkan' ? 5200 : 500);
  }
}

function render() {
  stopVoiceIfLeaving();
  if (S.screen === 'mulai') renderMulai();
  else if (S.screen === 'siapkan') renderSiapkan();
  else if (S.screen === 'mengajar') renderMengajar();
  else renderRingkasan();
}

// ── 1 · Mulai ───────────────────────────────────────────────────────────────
function renderMulai() {
  const f = S.form;
  const grades = ['Kelas 3', 'Kelas 4', 'Kelas 5', 'Kelas 6', 'Kelas 7', 'Kelas 8'];
  const mins = [40, 70, 80, 120];
  app.innerHTML = `
  <div class="mulai">
    <header class="appbar">
      <span style="display:flex;align-items:center;gap:10px">${logo()}<span class="wordmark">Trido</span></span>
      <div class="grow">${stepper()}</div>
      <button class="btn btn-ghost" data-act="tour">${ic('help', 18)}Cara pakai</button>
    </header>
    <main>
      <form class="hero" data-form="start">
        <h1>Mau mengajar <span>apa hari ini?</span></h1>
        <p>Ceritakan topiknya. Tim agen Trido menyusun pelajaran lengkap untuk Anda periksa, lalu Anda mengajar langsung di papan.</p>
        <div class="field">
          <label for="topic">Topik pelajaran</label>
          <input id="topic" class="input" name="topic" value="${esc(f.topic)}" placeholder="Contoh: siklus air, pecahan, teks prosedur" autocomplete="off" required>
          <div class="examples"><span class="muted" style="font-size:13px">Coba:</span>
            ${['Siklus air', 'Pecahan senilai', 'Teks prosedur'].map((x) => `<button type="button" class="btn btn-chip" data-act="example" data-v="${x}">${x}</button>`).join('')}
          </div>
        </div>
        <div class="field"><span class="lbl" id="g-l">Kelas</span>
          <div class="choices" role="group" aria-labelledby="g-l">${grades.map((g) => `<button type="button" class="choice" data-act="grade" data-v="${g}" aria-pressed="${g === f.grade}">${g}</button>`).join('')}</div>
        </div>
        <div class="field"><span class="lbl" id="m-l">Lama pelajaran</span>
          <div class="choices" role="group" aria-labelledby="m-l">${mins.map((m) => `<button type="button" class="choice" data-act="mins" data-v="${m}" aria-pressed="${m === f.minutes}">${m} menit</button>`).join('')}</div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button type="submit" class="btn btn-primary btn-lg">${ic('logo', 18)}Siapkan dengan Trido</button>
          <button type="button" class="btn btn-ghost btn-lg" data-act="blank">Langsung ke papan kosong</button>
        </div>
      </form>
      <div class="side-col">
        <section class="how" aria-labelledby="how-t">
          <h2 id="how-t">Begini alurnya</h2>
          ${[['1', 'Rencanakan', 'Tulis topik, kelas, dan lama pelajaran. Cukup satu kalimat.', 'background:#1550aa;color:#fff'],
             ['2', 'Siapkan', 'Trido menyusun 3 bagian Kurikulum Merdeka dan kuis. Anda periksa dan ubah sesukanya.', 'background:#ffcc00'],
             ['3', 'Mengajar', 'Layar berubah jadi papan besar. Alat ada di bawah, terjangkau dari kiri maupun kanan.', 'background:#0a1a3a;color:#fff'],
             ['4', 'Ringkasan', 'Lihat apa yang sudah diajarkan, simpan, dan bagikan ke siswa.', 'background:rgba(19,138,90,.15);color:#138a5a']]
            .map(([n, t, d, st]) => `<div class="how-row"><span class="num" style="${st}">${n}</span><div><b>${t}</b><span>${d}</span></div></div>`).join('')}
        </section>
        <section class="recent" aria-labelledby="rec-t">
          <h2 id="rec-t">Lanjutkan</h2>
          <button class="recent-item" data-act="resume"><span class="thumb">${ic('pages', 22)}</span><span><b style="display:block;font-size:15px">Siklus Air · Kelas 5</b><span class="muted" style="font-size:13px">Siap diajarkan · 70 menit</span></span></button>
        </section>
      </div>
    </main>
    <p class="proto-note">Prototipe alur. AI disimulasikan dengan contoh tetap; tidak ada data yang dikirim.</p>
  </div>`;
}

// ── 2 · Siapkan ─────────────────────────────────────────────────────────────
function startPrepare() {
  const f = S.form;
  S.lesson = buildLesson(f.topic, f.grade, f.minutes);
  S.current = 0; S.shown = 0; S.aiUndo = []; S.marks = {}; S.strokes = {}; S.redo = {};
  S.log = [{ who: 'me', text: `Siapkan pelajaran ${f.minutes} menit tentang ${f.topic.toLowerCase()} untuk ${f.grade.toLowerCase()}.` },
    { who: 'agents', steps: [
      ['Perancang Pelajaran', 'menyusun 3 bagian'], ['Perancang Asesmen', 'membuat kuis'],
      ['Pendamping Inklusi', 'menyiapkan versi mudah dibaca'], ['Pencari Sumber', 'mengecek sumber'],
    ], done: 0 }];
  S.busy = true;
  S.teaching = false;
  go('siapkan');
  const agents = S.log[1];
  let k = 0;
  const tick = () => {
    k++;
    agents.done = k;
    S.shown = Math.min(S.lesson.sections.length, k);
    if (k < 4) { setTimeout(tick, 1000); }
    else {
      S.shown = S.lesson.sections.length;
      S.busy = false;
      S.log.push({ who: 'ai', text: `Pelajaran “${S.lesson.title}” siap: 3 bagian dan kuis ${S.lesson.sections[3].questions.length} soal. Periksa tiap bagian, lalu tandai “Sudah diperiksa”.` });
      S.log.push({ who: 'result', text: `${S.lesson.sections.length} bagian ditambahkan` });
    }
    if (S.screen === 'siapkan') renderSiapkan();
  };
  setTimeout(tick, 900);
}

function sectionNum(s, i) {
  return s.phase === 'kuis' ? ic('check', 16, 2.6) : String(i + 1);
}

function pageArt(kind) {
  if (kind === 'cycle') return `<svg viewBox="0 0 250 300" role="img" aria-label="Gambar siklus air"><rect width="250" height="300" fill="#f2f6fd"/><circle cx="196" cy="50" r="24" fill="#ffcc00"/><g fill="#fff" stroke="#1550aa" stroke-width="3"><ellipse cx="96" cy="78" rx="52" ry="26"/><ellipse cx="70" cy="70" rx="26" ry="20"/><ellipse cx="122" cy="66" rx="28" ry="22"/></g><g stroke="#1550aa" stroke-width="3" stroke-linecap="round"><path d="M70 120v18M96 128v18M122 120v18M83 152v14M109 152v14"/></g><path d="M0 232c30-12 60 12 90 0s60-12 90 0 50 10 70 0v68H0z" fill="#1550aa"/><g fill="none" stroke="#0d3a80" stroke-width="2.5" stroke-dasharray="4 7" stroke-linecap="round"><path d="M176 222c-8-30 12-50 0-80s10-40 0-60"/><path d="M206 222c-8-30 12-50 0-80"/></g><text x="18" y="282" font-family="Inter" font-size="14" font-weight="700" fill="#fff">Laut</text><text x="150" y="140" font-family="Inter" font-size="13" font-weight="600" fill="#0d3a80">Uap</text></svg>`;
  if (kind === 'glass') return `<svg viewBox="0 0 250 300" role="img" aria-label="Gelas berisi air hangat ditutup piring berisi es"><rect width="250" height="300" fill="#f2f6fd"/><rect x="40" y="88" width="170" height="16" rx="8" fill="#0a1a3a"/><g fill="#fff" stroke="#1550aa" stroke-width="3"><rect x="70" y="58" width="30" height="28" rx="5"/><rect x="108" y="54" width="30" height="32" rx="5"/><rect x="146" y="60" width="30" height="26" rx="5"/></g><path d="M70 112h110l-12 150H82z" fill="#fff" stroke="#1550aa" stroke-width="3"/><path d="M76 170h98l-7 90H83z" fill="#1550aa" opacity=".85"/><g fill="#1550aa"><circle cx="98" cy="122" r="4"/><circle cx="125" cy="128" r="4"/><circle cx="150" cy="120" r="4"/></g><g fill="none" stroke="#5b6680" stroke-width="2.5" stroke-linecap="round"><path d="M100 160c-6-10 6-14 0-24M126 160c-6-10 6-14 0-24M150 160c-6-10 6-14 0-24"/></g></svg>`;
  if (kind === 'home') return `<svg viewBox="0 0 250 300" role="img" aria-label="Rumah dengan keran air"><rect width="250" height="300" fill="#f2f6fd"/><path d="M40 140l85-70 85 70v110H40z" fill="#fff" stroke="#1550aa" stroke-width="3"/><rect x="104" y="180" width="42" height="70" rx="4" fill="#ffcc00"/><path d="M170 120h36v18h-12v14" fill="none" stroke="#0a1a3a" stroke-width="5" stroke-linecap="round"/><g fill="#1550aa"><path d="M194 164c-5 7-5 11 0 11s5-4 0-11zM194 186c-5 7-5 11 0 11s5-4 0-11z"/></g></svg>`;
  return `<svg viewBox="0 0 250 300" role="img" aria-label="Ilustrasi ide"><rect width="250" height="300" fill="#f2f6fd"/><circle cx="125" cy="130" r="56" fill="#ffcc00"/><rect x="104" y="196" width="42" height="34" rx="8" fill="#0a1a3a"/><g stroke="#1550aa" stroke-width="5" stroke-linecap="round"><path d="M125 46v-20M58 70L44 56M192 70l14-14M40 130H20M210 130h20"/></g></svg>`;
}

function renderLog() {
  return S.log.map((m) => {
    if (m.who === 'me') return `<p class="msg-me">${esc(m.text)}</p>`;
    if (m.who === 'ai') return `<p class="msg-ai">${esc(m.text)}</p>`;
    if (m.who === 'result') return `<div class="result">${ic('check', 18, 2.6).replace('currentColor', '#138a5a')}<span>${esc(m.text)}</span>${S.aiUndo.length ? `<button class="btn btn-secondary" style="box-shadow:none" data-act="ai-undo">Batalkan</button>` : ''}</div>`;
    return `<div class="agents"><b>${m.done < m.steps.length ? 'Tim agen sedang bekerja…' : 'Tim agen selesai'}</b>${m.steps.map(([n, d], k) => {
      const st = k < m.done ? 'ok' : k === m.done ? 'run' : 'wait';
      return `<div class="agent ${st === 'wait' ? 'waiting' : ''}"><span class="st ${st}">${st === 'ok' ? ic('check', 12, 3.5) : ''}</span><span><b>${n}</b> · ${d}</span></div>`;
    }).join('')}</div>`;
  }).join('');
}

function renderSiapkan() {
  const L = S.lesson;
  const secs = L.sections;
  const cur = S.current < S.shown ? secs[S.current] : null;
  const checked = secs.filter((s) => s.checked).length;
  const total = secs.filter((s) => s.phase !== 'kuis').reduce((a, s) => a + s.minutes, 0);
  const logEl = $('.log');
  const keepScroll = logEl ? logEl.scrollTop : 0;
  app.innerHTML = `
  <div class="siapkan">
    <header class="appbar">
      <button class="icon-btn" data-act="home" aria-label="Kembali ke awal">${ic('left')}</button>
      <div style="display:flex;flex-direction:column;gap:2px;min-width:0"><b style="font-size:15px">${esc(L.title)}</b><span class="muted" style="font-size:12px">${esc(L.grade)} · ${L.minutes} menit · tersimpan otomatis</span></div>
      <div class="grow">${stepper()}</div>
      <button class="icon-btn" data-act="tour" aria-label="Cara pakai layar ini">${ic('help')}</button>
      <button class="btn btn-secondary" data-act="share">${ic('share', 18)}Bagikan</button>
      <button id="btn-start" class="btn btn-primary" data-act="teach" ${S.busy ? 'disabled style="opacity:.5"' : ''}>${ic('play', 16)}${S.teaching ? 'Lanjut mengajar' : 'Mulai mengajar'}</button>
    </header>
    <div class="studio">
      <aside class="outline" aria-label="Alur pelajaran">
        <div class="outline-head"><b>Alur pelajaran</b><span class="muted" style="font-size:12px">${total} / ${L.minutes} menit</span></div>
        ${secs.map((s, i) => i < S.shown
          ? `<button class="sec" data-act="sel" data-i="${i}" aria-current="${i === S.current}"><span class="num" style="${NUM_BG[s.phase]}">${sectionNum(s, i)}</span><span class="t"><small>${PHASES[s.phase]}${s.minutes ? ' · ' + s.minutes + ' mnt' : ` · ${s.questions.length} soal`}</small><span>${esc(s.title)}</span></span>${s.checked ? `<span class="chk" aria-label="Sudah diperiksa">${ic('check', 12, 3.5)}</span>` : ''}</button>`
          : `<div class="sec ghost" aria-hidden="true"><span class="num">·</span><span class="t"><small>Menyusun…</small><span>&nbsp;</span></span></div>`).join('')}
        <button class="btn btn-ghost" style="justify-content:flex-start;color:#1550aa" data-act="add">${ic('plus', 18)}Tambah bagian</button>
        <div class="ready">
          <b>${checked === secs.length ? 'Siap diajarkan' : `Diperiksa ${checked} dari ${secs.length}`}</b>
          <div class="bar"><i style="width:${(checked / secs.length) * 100}%"></i></div>
          <p>${checked === secs.length ? 'Semua bagian sudah Anda periksa. Tekan “Mulai mengajar”.' : 'Tandai tiap bagian setelah Anda baca. Anda tetap bisa mengajar kapan saja.'}</p>
        </div>
      </aside>
      <section class="stage" aria-label="Halaman papan">
        <div class="stage-tools">
          ${cur ? `<button class="btn btn-secondary" data-act="check" aria-pressed="${cur.checked}" style="${cur.checked ? 'color:#0d5a3b' : ''}">${ic('check', 18, 2.6)}${cur.checked ? 'Sudah diperiksa' : 'Tandai sudah diperiksa'}</button>
          ${cur.phase !== 'kuis' ? `<button class="btn btn-secondary" data-act="simple">${ic('wand', 18)}${cur.isSimple ? 'Kembali ke versi biasa' : 'Buat lebih mudah dibaca'}</button>` : `<button class="btn btn-secondary" data-act="more-q">${ic('plus', 18)}Tambah soal</button>`}` : ''}
        </div>
        ${pageHtml(cur, S.current, 'edit')}
        <div class="thumbs" aria-label="Halaman">${secs.slice(0, S.shown).map((s, i) => `<button class="thumb-btn" data-act="sel" data-i="${i}" aria-current="${i === S.current}"><span>${s.phase === 'kuis' ? 'Kuis' : i + 1 + ' · ' + PHASES[s.phase]}</span><span style="font-weight:500;color:#5b6680">${esc(s.title).slice(0, 26)}</span></button>`).join('')}</div>
        ${cur ? `<div class="notes"><label for="notes">${ic('notes', 16)}Catatan guru · hanya tampil di layar Anda saat mengajar</label><textarea id="notes" data-edit="notes">${esc(cur.notes || '')}</textarea></div>` : ''}
      </section>
      <aside class="assist" aria-label="Asisten">
        <div class="assist-head"><b>Asisten</b><span class="status ${S.busy ? 'busy' : ''}"><i></i>${S.busy ? 'Sedang menyusun' : 'Siap membantu'}</span></div>
        <div class="log" aria-live="polite">${renderLog()}</div>
        <div class="composer">
          <div class="chips">
            <button class="btn btn-chip" data-act="say" data-v="Buat bagian ini lebih mudah dibaca">Lebih mudah dibaca</button>
            <button class="btn btn-chip" data-act="say" data-v="Tambah satu soal kuis">Tambah soal kuis</button>
            <button class="btn btn-chip" data-act="say" data-v="Beri ide pembuka yang menarik">Ide pembuka</button>
          </div>
          <form class="ask-row" data-form="ask">
            <label for="ask-in" class="sr">Pesan untuk Asisten</label>
            <input id="ask-in" placeholder="${S.busy ? 'Tunggu sebentar…' : 'Minta perubahan dengan kalimat biasa…'}" ${S.busy ? 'disabled' : ''} autocomplete="off">
            <button type="submit" class="send" aria-label="Kirim">${ic('send', 18)}</button>
          </form>
        </div>
      </aside>
    </div>
  </div>`;
  const log = $('.log');
  if (log) log.scrollTop = Math.max(keepScroll, log.scrollHeight);
}

function snapshot() { S.aiUndo.push(JSON.stringify(S.lesson)); }

function assistantSay(text) {
  if (S.busy || !text.trim()) return;
  const t = text.toLowerCase();
  S.log.push({ who: 'me', text });
  S.busy = true;
  renderSiapkan();
  setTimeout(() => {
    const s = S.lesson.sections[S.current];
    S.log = S.log.filter((m) => m.who !== 'result');
    if (/mudah|sederhana|simple/.test(t) && s.phase !== 'kuis') {
      snapshot(); s.isSimple = true;
      S.log.push({ who: 'ai', text: `Bagian “${s.title}” sekarang memakai kalimat pendek dan kata sehari-hari.` });
      S.log.push({ who: 'result', text: '1 bagian diubah' });
    } else if (/soal|kuis/.test(t)) {
      snapshot(); addQuestion();
      S.log.push({ who: 'ai', text: 'Satu soal baru ditambahkan di akhir kuis.' });
      S.log.push({ who: 'result', text: '1 soal ditambahkan' });
    } else if (/pembuka|ide|menarik/.test(t)) {
      snapshot(); s.notes = 'Pembuka: tunjukkan gelas berembun dari kulkas. Tanya: “Air ini datang dari mana?” ' + (s.notes || '');
      S.log.push({ who: 'ai', text: 'Ide pembuka saya taruh di catatan guru bagian ini, supaya hanya Anda yang melihat.' });
      S.log.push({ who: 'result', text: 'Catatan guru diubah' });
    } else if (/timer/.test(t)) {
      S.log.push({ who: 'ai', text: `Timer akan berjalan otomatis ${s.minutes || 5} menit saat bagian ini dibuka di mode Mengajar.` });
    } else {
      S.log.push({ who: 'ai', text: 'Di prototipe ini saya hanya mengerti beberapa permintaan: “lebih mudah dibaca”, “tambah soal”, “ide pembuka”, atau “timer”. Di aplikasi asli, tim agen mengerjakan permintaan apa pun.' });
    }
    S.busy = false;
    renderSiapkan();
  }, 1300);
}

function addQuestion() {
  const q = S.lesson.sections.find((x) => x.phase === 'kuis');
  q.questions.push({ q: 'Air hujan yang meresap ke tanah menjadi…', options: ['Air tanah', 'Awan', 'Uap', 'Es'], answer: 0 });
}

// ── 3 · Mengajar ────────────────────────────────────────────────────────────
function startTeaching(blank) {
  if (blank || !S.lesson) {
    S.lesson = blank ? { title: 'Papan kosong', grade: '', minutes: 0, sections: [{ id: 'b1', phase: 'blank', minutes: 0, title: '', points: [], notes: '' }] } : buildLesson('Siklus air', 'Kelas 5', 70);
    if (!blank) S.lesson.sections.forEach((s) => { s.checked = true; });
  }
  S.current = 0;
  S.stats = { start: Date.now(), visited: new Set([0]), reveals: 0, asks: 0, spent: {}, enter: Date.now(), at: 0 };
  S.teaching = true;
  S.quiz = { i: 0, picked: null, revealed: {} };
  S.extra = null;
  S.tool = 'pen';
  setTimerFor(0);
  go('mengajar');
}

function setTimerFor(i) {
  const s = S.lesson.sections[i];
  const m = s && s.minutes ? s.minutes : 0;
  S.timer = { left: m * 60, total: m * 60, running: m > 0 };
}

setInterval(() => {
  if (S.screen !== 'mengajar' || !S.timer.running) return;
  S.timer.left -= 1;
  if (S.timer.left === 0) toast('Waktu bagian ini habis. Lanjut ke bagian berikutnya?');
  paintTimer();
}, 1000);

function fmt(sec) {
  const neg = sec < 0, a = Math.abs(sec);
  return (neg ? '+' : '') + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0');
}

function paintTimer() {
  const el = $('.timer');
  if (!el) return;
  const { left, total } = S.timer;
  const frac = total ? Math.max(0, left / total) : 0;
  el.classList.toggle('over', left < 0);
  el.querySelector('b').textContent = total ? fmt(left) : '--:--';
  el.querySelector('.ring').style.background = `conic-gradient(${left < 0 ? '#d4314b' : '#ffcc00'} 0 ${frac * 100}%, rgba(10,26,58,.1) ${frac * 100}% 100%)`;
  el.setAttribute('aria-label', `Timer ${total ? fmt(left) : 'mati'}, ketuk untuk ${S.timer.running ? 'jeda' : 'jalankan'}`);
}

function markText(text, sid) {
  let out = esc(text);
  (S.marks[sid] || []).forEach(({ word, style }) => {
    const re = new RegExp('(' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i');
    out = out.replace(re, `<mark class="${style}">$1</mark>`);
  });
  return out;
}

function captionHtml() {
  const v = S.voice;
  if (!v.on && !v.text) return '';
  const demo = v.on ? `<span class="demo"><button data-act="vcmd" data-v="Trido, lanjut">“Trido, lanjut”</button><button data-act="vcmd" data-v="Trido, lingkari ${esc(currentKeyword())}">“Trido, lingkari…”</button><button data-act="vcmd" data-v="Trido, batalkan">“Trido, batalkan”</button></span>` : '';
  return `<div class="float caption" role="status">${ic('ear', 20)}<span>${esc(v.text || 'Mendengarkan. Mulai dengan “Trido”.')}</span>${demo}</div>`;
}

function currentKeyword() {
  const s = S.lesson.sections[S.current];
  return (s && s.keyword) || 'kata';
}

// Ink: one stroke list per section, drawn on a full-screen canvas.
let ctx = null;
function setupInk() {
  const c = $('#ink');
  ctx = c.getContext('2d');
  const size = () => { const r = devicePixelRatio || 1; c.width = innerWidth * r; c.height = innerHeight * r; ctx.setTransform(r, 0, 0, r, 0, 0); redraw(); };
  size();
  addEventListener('resize', size);
  let stroke = null;
  c.addEventListener('pointerdown', (e) => {
    if (S.pop && S.pop !== 'pens') { S.pop = null; renderMengajar(); }
    const t = S.tool;
    stroke = { tool: t, color: t === 'hl' ? 'rgba(255,204,0,.45)' : S.color, width: t === 'hl' ? 26 : t === 'erase' ? 40 : S.width, pts: [[e.clientX, e.clientY]] };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => { if (!stroke) return; stroke.pts.push([e.clientX, e.clientY]); redraw(stroke); });
  c.addEventListener('pointerup', () => {
    if (!stroke) return;
    const id = S.lesson.sections[S.current].id;
    (S.strokes[id] = S.strokes[id] || []).push(stroke);
    S.redo[id] = [];
    stroke = null;
    redraw();
  });
}

function drawStroke(st) {
  ctx.save();
  ctx.globalCompositeOperation = st.tool === 'erase' ? 'destination-out' : 'source-over';
  ctx.strokeStyle = st.tool === 'erase' ? '#000' : st.color;
  ctx.lineWidth = st.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  st.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (st.pts.length === 1) ctx.lineTo(st.pts[0][0] + .1, st.pts[0][1]);
  ctx.stroke();
  ctx.restore();
}

function redraw(live) {
  if (!ctx || S.screen !== 'mengajar') return;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const id = S.lesson.sections[S.current].id;
  (S.strokes[id] || []).forEach(drawStroke);
  if (live) drawStroke(live);
}

function goto(i) {
  const last = S.lesson.sections.length - 1;
  if (i < 0 || i > last) return;
  S.current = i; S.extra = null; S.pop = null;
  S.quiz = { i: 0, picked: null, revealed: S.quiz.revealed };
  S.stats.visited.add(i);
  track();
  // The quiz is answered by tapping, so the pen steps aside there.
  if (S.lesson.sections[i].phase === 'kuis' && S.tool !== 'pilih') { S.tool = 'pilih'; toast('Mode Pilih aktif supaya pilihan jawaban bisa diketuk.'); }
  setTimerFor(i);
  renderMengajar();
}

function aiTeach(kind) {
  const s = S.lesson.sections[S.current];
  S.stats.asks++;
  S.pop = null;
  if (s.phase === 'kuis' || s.phase === 'blank') {
    if (kind === 'quiz') { toast('Ini sudah halaman kuis.'); }
    else toast('Buka bagian pelajaran dulu untuk memakai ini.');
    renderMengajar();
    return;
  }
  if (kind === 'mark') { mark(currentKeyword(), 'circle'); return; }
  if (kind === 'simple') { s.isSimple = !s.isSimple; toast(s.isSimple ? 'Kartu memakai versi mudah dibaca.' : 'Kembali ke versi biasa.'); }
  if (kind === 'example') S.extra = { title: 'Contoh lain', text: /air/i.test(S.lesson.title) ? 'Kaca mobil berembun di pagi hari: uap air di udara mengembun saat menyentuh kaca yang dingin.' : 'Contoh dari kehidupan sehari-hari muncul di sini, disusun tim agen sesuai kelas Anda.' };
  if (kind === 'quiz') { goto(S.lesson.sections.length - 1); toast('Pindah ke kuis.'); return; }
  renderMengajar();
}

function mark(word, style) {
  const s = S.lesson.sections[S.current];
  const all = [s.title, ...(s.isSimple ? s.simple : s.points || [])].join(' ');
  if (!word || !new RegExp(word, 'i').test(all)) { say(`Tidak menemukan “${word}” di kartu ini.`); return; }
  (S.marks[s.id] = S.marks[s.id] || []).push({ word, style });
  say(`Melingkari “${word}”. Ucapkan “Trido, batalkan” untuk mengembalikan.`);
}

function say(text) {
  S.voice.text = text;
  renderMengajar();
  clearTimeout(say.h);
  say.h = setTimeout(() => { S.voice.text = ''; if (S.screen === 'mengajar') renderMengajar(); }, 5000);
}

function undo() {
  const id = S.lesson.sections[S.current].id;
  const marks = S.marks[id] || [];
  const strokes = S.strokes[id] || [];
  if (strokes.length) { (S.redo[id] = S.redo[id] || []).push(strokes.pop()); redraw(); return; }
  if (marks.length) { marks.pop(); renderMengajar(); return; }
  toast('Tidak ada yang bisa diurungkan di halaman ini.');
}

function redoStroke() {
  const id = S.lesson.sections[S.current].id;
  const r = S.redo[id] || [];
  if (!r.length) { toast('Tidak ada yang bisa diulangi.'); return; }
  (S.strokes[id] = S.strokes[id] || []).push(r.pop());
  redraw();
}

// Voice: real speech recognition when the browser has it; demo buttons otherwise.
let rec = null;
function toggleVoice() {
  if (S.voice.on) { stopVoice(); return; }
  S.voice = { on: true, text: '', real: false };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    try {
      rec = new SR();
      rec.lang = 'id-ID'; rec.continuous = true; rec.interimResults = false;
      rec.onresult = (e) => runVoice(e.results[e.results.length - 1][0].transcript);
      rec.onerror = () => { S.voice.real = false; renderMengajar(); };
      rec.onend = () => { if (S.voice.on && S.voice.real) try { rec.start(); } catch (_) { /* restarting */ } };
      rec.start();
      S.voice.real = true;
    } catch (_) { S.voice.real = false; }
  }
  renderMengajar();
}
function stopVoice() { S.voice = { on: false, text: '' }; if (rec) { rec.onend = null; try { rec.stop(); } catch (_) { /* already stopped */ } rec = null; } if (S.screen === 'mengajar') renderMengajar(); }
function stopVoiceIfLeaving() { if (S.screen !== 'mengajar' && S.voice.on) { S.voice = { on: false, text: '' }; if (rec) { rec.onend = null; try { rec.stop(); } catch (_) { /* stopped */ } rec = null; } } }

function runVoice(raw) {
  const t = raw.toLowerCase().trim();
  const m = /trido[,\s]+(.*)$/.exec(t);
  if (!m) { S.voice.text = `“${raw}” · mulai dengan “Trido” agar saya tahu itu perintah.`; renderMengajar(); return; }
  const c = m[1].replace(/[.!?]$/, '');
  if (/^(lanjut|berikutnya|next)/.test(c)) { goto(S.current + 1); say('Bagian berikutnya.'); }
  else if (/^(kembali|sebelumnya)/.test(c)) { goto(S.current - 1); say('Bagian sebelumnya.'); }
  else if (/^lingkari\s+(.+)/.test(c)) mark(/^lingkari\s+(.+)/.exec(c)[1], 'circle');
  else if (/^(stabilo|tandai)\s+(.+)/.test(c)) mark(/^(stabilo|tandai)\s+(.+)/.exec(c)[2], 'hl');
  else if (/^(batalkan|urungkan)/.test(c)) { undo(); say('Dibatalkan.'); }
  else if (/^timer/.test(c)) { S.timer.running = !S.timer.running; say(S.timer.running ? 'Timer berjalan.' : 'Timer dijeda.'); }
  else if (/^kuis/.test(c)) aiTeach('quiz');
  else if (/^(berhenti|stop)/.test(c)) stopVoice();
  else say(`Belum mengerti “${c}”. Coba “Trido, lanjut” atau “Trido, lingkari …”.`);
}

// ── 4 · Ringkasan ───────────────────────────────────────────────────────────
function pageHtml(s, i, mode = 'edit') {
  const edit = mode === 'edit';
  const ce = (attrs) => (edit ? `contenteditable="true" ${attrs}` : '');
  const txt = (t) => (edit ? esc(t) : markText(t, s.id));
  if (!s) return `<div class="page empty-page"><div>${ic('wand', 36)}<p>Tim agen sedang menyusun bagian ini…</p></div></div>`;
  if (s.phase === 'blank') return '';
  if (s.phase === 'kuis') {
    if (edit) {
      return `<div class="page" style="flex-direction:column;gap:6px"><div style="display:flex;gap:10px;align-items:center"><span class="phase ph-kuis">Kuis</span><span class="meta">${s.questions.length} soal pilihan ganda</span></div>
      <h2 ${ce('data-edit="title"')}>${esc(s.title)}</h2>
      <div style="overflow:auto">${s.questions.map((q, k) => `<div class="quizq"><b>${k + 1}. ${esc(q.q)}</b><span>Jawaban: ${esc(q.options[q.answer])} · pilihan lain: ${q.options.filter((_, j) => j !== q.answer).map(esc).join(', ')}</span></div>`).join('')}</div></div>`;
    }
    const q = s.questions[S.quiz.i];
    const rev = S.quiz.revealed[S.quiz.i];
    return `<div class="page quiz">
      <div style="display:flex;gap:12px;align-items:center"><span class="phase ph-kuis">Kuis · soal ${S.quiz.i + 1} dari ${s.questions.length}</span>${rev ? '' : '<span class="meta">Biarkan siswa memilih dulu</span>'}</div>
      <h2>${esc(q.q)}</h2>
      <div class="opts">${q.options.map((o, k) => {
        const cls = rev ? (k === q.answer ? 'right' : 'wrong') : '';
        return `<button class="opt ${cls}" data-act="opt" data-k="${k}" aria-pressed="${S.quiz.picked === k}"><span class="l">${'ABCD'[k]}</span>${esc(o)}${rev && k === q.answer ? `<span class="ok-ic" aria-label="jawaban benar">${ic('check', 26, 3)}</span>` : ''}</button>`;
      }).join('')}</div>
      <div class="quiz-nav">
        <button class="btn btn-secondary btn-lg" data-act="q-prev" ${S.quiz.i === 0 ? 'disabled style="opacity:.4"' : ''}>${ic('left', 20)}Soal sebelumnya</button>
        ${rev ? `<button class="btn btn-secondary btn-lg" data-act="q-next" ${S.quiz.i === s.questions.length - 1 ? 'disabled style="opacity:.4"' : ''}>Soal berikutnya${ic('right', 20)}</button>`
              : `<button class="btn btn-primary btn-lg" data-act="reveal">Tunjukkan jawaban</button>`}
      </div>
    </div>`;
  }
  const pts = s.isSimple ? s.simple : s.points;
  return `<div class="page">
    <div class="col">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="phase ph-${s.phase}">${i + 1} · ${PHASES[s.phase]}</span><span class="meta">${s.minutes} menit</span>${s.isSimple ? '<span class="phase" style="background:rgba(19,138,90,.12);color:#0d5a3b">Mudah dibaca</span>' : ''}</div>
      <h2 ${ce('data-edit="title" aria-label="Judul bagian"')}>${txt(s.title)}</h2>
      <ol>${pts.map((p, k) => `<li ${ce(`data-edit="point" data-k="${k}"`)}>${txt(p)}</li>`).join('')}</ol>
      <span class="src">${s.source ? 'Sumber: <a href="https://id.wikipedia.org/wiki/Siklus_air" target="_blank" rel="noopener">Wikipedia · Siklus air</a>' : '<span style="color:#8a5a00;font-weight:600">Belum ada sumber · periksa isinya</span>'}</span>
    </div>
    <div class="art">${pageArt(s.art)}</div>
    ${!edit && S.extra ? `<aside class="note-extra"><b>${esc(S.extra.title)}<button class="icon-btn" data-act="extra-x" aria-label="Tutup catatan">${ic('x', 18)}</button></b><p>${esc(S.extra.text)}</p></aside>` : ''}
  </div>`;
}

function boardHtml() {
  return pageHtml(S.lesson.sections[S.current], S.current, 'show');
}

function popHtml() {
  const s = S.lesson.sections[S.current];
  switch (S.pop) {
    case 'pens': return `<div class="pop pens" role="dialog" aria-label="Warna dan tebal pena">
      ${[['#0a1a3a', 'Hitam'], ['#1550aa', 'Biru'], ['#d4314b', 'Merah'], ['#138a5a', 'Hijau']].map(([c, n]) => `<button class="c" style="background:${c}" data-act="color" data-v="${c}" aria-label="${n}" aria-pressed="${S.color === c}"></button>`).join('')}
      <span class="divider"></span>
      ${[[3, 'Tipis', 2], [6, 'Sedang', 5], [12, 'Tebal', 9]].map(([w, n, h]) => `<button class="w" data-act="width" data-v="${w}" aria-label="${n}" aria-pressed="${S.width === w}"><i style="height:${h}px"></i></button>`).join('')}
    </div>`;
    case 'ask': return `<div class="pop sheet" role="dialog" aria-label="Tanya Trido">
      <div style="display:flex;justify-content:space-between;align-items:center"><h3>Tanya Trido</h3><button class="icon-btn" data-act="close-pop" aria-label="Tutup">${ic('x')}</button></div>
      <div class="grid">
        <button class="big-chip" data-act="ai" data-v="mark">${ic('circle')}Lingkari kata kunci</button>
        <button class="big-chip" data-act="ai" data-v="simple">${ic('wand')}${s.isSimple ? 'Kembali ke versi biasa' : 'Jelaskan lebih sederhana'}</button>
        <button class="big-chip" data-act="ai" data-v="example">${ic('bulb')}Beri contoh lain</button>
        <button class="big-chip" data-act="ai" data-v="quiz">${ic('list')}Langsung ke kuis</button>
      </div>
      <form class="ask-row" data-form="ask-teach"><label for="ask-t" class="sr">Minta Trido</label><input id="ask-t" placeholder="Atau ketik permintaan…" autocomplete="off"><button type="submit" class="send" aria-label="Kirim">${ic('send', 18)}</button></form>
    </div>`;
    case 'tools': return `<div class="pop tools-pop" role="dialog" aria-label="Alat kelas">
      <button class="big-chip" data-act="pick">${ic('users')}Pilih siswa secara acak</button>
      <button class="big-chip" data-act="timer5">${ic('timer')}Timer 5 menit</button>
      <button class="big-chip" data-act="redo">${ic('redo')}Ulangi coretan</button>
      <button class="big-chip" data-act="clear">${ic('erase')}Hapus semua coretan halaman ini</button>
    </div>`;
    case 'menu': return `<div class="pop tools-pop" role="dialog" aria-label="Menu">
      <button class="big-chip" data-act="pop" data-v="pages">${ic('pages')}Semua halaman</button>
      <button class="big-chip" data-act="pop" data-v="notes">${ic('notes')}Catatan guru</button>
      <button class="big-chip" data-act="swap">${ic('arrow')}Tukar sisi alat (kiri ↔ kanan)</button>
      <button class="big-chip" data-act="voice-help">${ic('ear')}Daftar perintah suara</button>
      <button class="big-chip" data-act="back-prep">${ic('left')}Kembali ke Siapkan</button>
      <button class="big-chip" data-act="finish" style="background:rgba(19,138,90,.1);color:#0d5a3b;box-shadow:none">${ic('check')}Selesai mengajar</button>
    </div>`;
    case 'pages': return `<aside class="panel panel-left" aria-label="Halaman"><h3>Halaman <button class="icon-btn" data-act="close-pop" aria-label="Tutup">${ic('x')}</button></h3>
      ${S.lesson.sections.map((x, i) => `<button class="pg" data-act="goto" data-i="${i}" aria-current="${i === S.current}"><span class="num" style="${NUM_BG[x.phase] || 'background:#eee'}">${x.phase === 'kuis' ? ic('check', 16, 2.6) : i + 1}</span><span>${esc(x.title || 'Halaman kosong')}</span></button>`).join('')}
    </aside>`;
    case 'notes': return `<aside class="panel panel-right" aria-label="Catatan guru"><h3>Catatan guru <button class="icon-btn" data-act="close-pop" aria-label="Tutup">${ic('x')}</button></h3>
      <p class="muted" style="margin:0;font-size:14px">Hanya untuk Anda. Siswa tidak melihat ini bila layar dibagikan.</p>
      <label for="tnotes" class="sr">Catatan</label><textarea id="tnotes" data-edit="notes">${esc(s.notes || '')}</textarea>
    </aside>`;
    case 'pick': {
      const names = ['Ayu', 'Bima', 'Citra', 'Dimas', 'Eka', 'Fajar', 'Gita', 'Hana', 'Indra', 'Joko'];
      return `<div class="pick" role="dialog" aria-label="Siswa terpilih"><span class="muted">Giliran menjawab</span><b>${names[Math.floor(Math.random() * names.length)]}</b><div style="display:flex;gap:10px"><button class="btn btn-secondary btn-lg" data-act="pick">Pilih lagi</button><button class="btn btn-primary btn-lg" data-act="close-pop">Selesai</button></div></div>`;
    }
    default: return '';
  }
}

function renderMengajar() {
  const L = S.lesson;
  const s = L.sections[S.current];
  const last = L.sections.length - 1;
  const tool = (id, icon, label, extra = '') => `<button class="tool" data-act="tool" data-v="${id}" aria-pressed="${S.tool === id}">${ic(icon, 26)}${label}${extra}</button>`;
  if (!$('.mengajar')) {
    app.innerHTML = `<div class="mengajar">
      <canvas id="ink" aria-label="Papan tulis untuk menulis"></canvas>
      <div class="board" id="board"></div>
      <div id="chrome"></div>
    </div>`;
    setupInk();
  }
  $('.mengajar').className = 'mengajar mode-' + S.tool;
  $('#board').innerHTML = boardHtml();
  const hasNotes = !!(s.notes && s.notes.trim());
  $('#chrome').innerHTML = `
    <div class="float where"><span style="display:grid;place-items:center;width:40px;height:40px;border-radius:999px;background:#1550aa">${ic('logo', 18)}</span><b>${esc(L.title)}</b>
      ${L.sections.length > 1 ? `<span class="segs" aria-label="Bagian ${S.current + 1} dari ${L.sections.length}">${L.sections.map((_, i) => `<i class="${i <= S.current ? 'on' : ''}"></i>`).join('')}</span>` : ''}</div>
    <div class="float topright"><button class="timer" data-act="timer"><span class="ring"></span><b>--:--</b></button></div>
    <button class="tab tab-left" data-act="pop" data-v="pages" aria-label="Buka semua halaman">${ic('pages', 20)}</button>
    <button class="tab tab-right" data-act="pop" data-v="notes" aria-label="Buka catatan guru${hasNotes ? ', ada catatan' : ''}">${ic('notes', 20)}${hasNotes ? '<span class="dot"></span>' : ''}</button>
    <nav class="dock ${S.swapped ? 'swapped' : ''}" aria-label="Alat papan">
      <div class="pod dock-left">
        ${tool('pen', 'pen', 'Pena', `<span class="sw" style="background:${S.color}"></span>`)}
        ${tool('hl', 'hl', 'Stabilo')}
        ${tool('erase', 'erase', 'Hapus')}
        ${tool('pilih', 'hand', 'Pilih')}
      </div>
      <div class="pod dock-mid">
        <button class="nav nav-prev" data-act="prev" aria-label="Bagian sebelumnya" ${S.current === 0 ? 'disabled' : ''}>${ic('left', 28, 2.5)}</button>
        <button id="ask" data-act="pop" data-v="ask" aria-expanded="${S.pop === 'ask'}"><span class="mk">${ic('logo', 22)}</span>Tanya Trido</button>
        ${S.current === last
          ? `<button class="nav finish" data-act="finish">${ic('check', 22, 2.6)}Selesai</button>`
          : `<button class="nav nav-next" data-act="next" aria-label="Bagian berikutnya">${ic('right', 28, 2.5)}</button>`}
      </div>
      <div class="pod dock-right">
        <button class="tool" data-act="undo">${ic('undo', 26)}Urungkan</button>
        <button class="tool" data-act="pop" data-v="tools" aria-pressed="${S.pop === 'tools'}">${ic('grid', 26)}Alat</button>
        <button class="tool voice" data-act="voice" aria-pressed="${S.voice.on}">${ic('ear', 26)}Hey Trido</button>
        <button class="tool" data-act="pop" data-v="menu" aria-pressed="${S.pop === 'menu'}">${ic('list', 26)}Menu</button>
      </div>
    </nav>
    ${captionHtml()}
    ${popHtml()}`;
  paintTimer();
  redraw();
}

function track() {
  const now = Date.now();
  if (S.stats.enter != null) S.stats.spent[S.stats.at] = (S.stats.spent[S.stats.at] || 0) + (now - S.stats.enter);
  S.stats.enter = now;
  S.stats.at = S.current;
}

function renderRingkasan() {
  const L = S.lesson;
  const mins = Math.max(1, Math.round((Date.now() - S.stats.start) / 60000));
  const used = (i) => Math.round((S.stats.spent[i] || 0) / 60000);
  app.innerHTML = `
  <div class="ringkasan">
    <header class="appbar">${logo()}<span class="wordmark">Trido</span><div class="grow">${stepper()}</div><button class="btn btn-ghost" data-act="home">Ke awal</button></header>
    <main>
      <section class="done-hero">
        <span class="badge">${ic('check', 40, 2.6)}</span>
        <div><h1>Pelajaran selesai</h1><p>${esc(L.title)}${L.grade ? ' · ' + esc(L.grade) : ''} · ${mins} menit${L.minutes ? ` dari rencana ${L.minutes} menit` : ''}. Papan dan coretan tersimpan di perangkat ini.</p></div>
      </section>
      <div class="two">
        <section class="cardbox"><h2>Rencana dan kenyataan</h2>
          <table class="plan"><thead><tr><th>Bagian</th><th>Rencana</th><th>Terpakai</th></tr></thead><tbody>
          ${L.sections.map((s, i) => {
            const seen = S.stats.visited.has(i);
            const u = used(i);
            const over = s.minutes && u > s.minutes;
            return `<tr><td>${esc(s.title || 'Halaman kosong')}${seen ? '' : ' <span class="muted">· belum dibuka</span>'}</td><td class="n">${s.minutes ? s.minutes + ' mnt' : '–'}</td><td class="n ${over ? 'over' : ''}">${seen ? (u < 1 ? '< 1 mnt' : u + ' mnt') : '–'}</td></tr>`;
          }).join('')}
          </tbody></table>
          ${S.stats.reveals ? `<p class="muted" style="margin:0;font-size:14px">${S.stats.reveals} jawaban kuis ditunjukkan di kelas.</p>` : ''}
        </section>
        <section class="cardbox reflect"><h2>Catatan untuk pertemuan berikutnya</h2>
          <label for="reflect" class="sr">Catatan refleksi</label>
          <textarea id="reflect" placeholder="Contoh: kelompok 3 belum paham pengembunan, ulangi di awal pertemuan.">${esc(S.reflect || '')}</textarea>
          <div class="actions">
            <button class="btn btn-primary" data-act="toast" data-v="Tersimpan di Riwayat bersama catatan Anda.">${ic('save', 18)}Simpan ke Riwayat</button>
            <button class="btn btn-secondary" data-act="toast" data-v="Tautan untuk siswa disalin.">${ic('share', 18)}Bagikan ke siswa</button>
            <button class="btn btn-secondary" data-act="toast" data-v="Gambar papan diunduh.">${ic('image', 18)}Unduh gambar papan</button>
          </div>
        </section>
      </div>
      <section class="cardbox"><h2>Pertemuan berikutnya</h2>
        <button class="recent-item" data-act="next-lesson"><span class="thumb">${ic('pages', 22)}</span><span style="flex:1"><b style="display:block;font-size:15px">${/air/i.test(L.title) ? 'Awan dan cuaca' : 'Lanjutan ' + esc(L.title)}</b><span class="muted" style="font-size:13px">Usulan Trido, menyambung pelajaran ini dan catatan Anda</span></span>${ic('arrow', 20)}</button>
      </section>
    </main>
  </div>`;
}

// ── Guided tour ─────────────────────────────────────────────────────────────
const TOURS = {
  mulai: [
    ['.stepper', 'Empat langkah', 'Bar ini selalu menunjukkan Anda sedang di langkah mana: Rencanakan, Siapkan, Mengajar, Ringkasan.'],
    ['#topic', 'Tulis topik', 'Cukup satu atau dua kata. Pilih kelas dan lama pelajaran di bawahnya.'],
    ['.hero .btn-primary', 'Biarkan Trido menyusun', 'Tim agen membuat 3 bagian Kurikulum Merdeka dan kuis. Anda tetap yang memutuskan.'],
  ],
  siapkan: [
    ['.outline', 'Alur pelajaran', 'Urutan pelajaran Anda. Ketuk satu bagian untuk melihat dan mengubahnya.'],
    ['.page', 'Halaman papan', 'Inilah yang dilihat siswa nanti. Ketuk teks mana pun untuk mengubahnya langsung.'],
    ['.stage-tools', 'Periksa satu per satu', 'Tandai bagian yang sudah Anda baca, atau buat versi yang lebih mudah dibaca.'],
    ['.notes', 'Catatan guru', 'Hanya muncul di layar Anda saat mengajar, tidak di papan siswa.'],
    ['.assist', 'Asisten', 'Minta perubahan dengan kalimat biasa. Setiap perubahan bisa dibatalkan.'],
    ['#btn-start', 'Mulai mengajar', 'Layar berubah jadi papan besar untuk kelas.'],
  ],
  mengajar: [
    ['.dock-left', 'Alat tangan kiri', 'Pena, stabilo, penghapus, dan Pilih (untuk menekan tombol di kartu). Ketuk Pena sekali lagi untuk ganti warna.'],
    ['.dock-mid', 'Pindah bagian dan Tanya Trido', 'Panah untuk bagian sebelum dan sesudahnya. Di bagian terakhir, panah kanan berubah jadi “Selesai”.'],
    ['.dock-right', 'Alat tangan kanan', 'Urungkan, alat kelas, Hey Trido, dan Menu. Di Menu ada “Tukar sisi alat” kalau Anda lebih sering berdiri di kanan.'],
    ['.timer', 'Timer otomatis', 'Berjalan sesuai lama tiap bagian. Ketuk untuk menjeda.'],
    ['.tab-right', 'Catatan guru', 'Tepi kanan membuka catatan Anda (titik kuning berarti ada catatan). Tepi kiri membuka semua halaman.'],
  ],
};
let tour = null;
function startTour(screen) {
  const steps = TOURS[screen];
  if (!steps) return;
  tour = { steps, i: 0 };
  paintTour();
}
function endTour() { tour = null; document.querySelectorAll('.tour-hole,.tour-tip,.tour-block').forEach((n) => n.remove()); }
function paintTour() {
  document.querySelectorAll('.tour-hole,.tour-tip,.tour-block').forEach((n) => n.remove());
  if (!tour) return;
  const [sel, title, text] = tour.steps[tour.i];
  const el = $(sel);
  if (!el) { if (tour.i < tour.steps.length - 1) { tour.i++; paintTour(); } else endTour(); return; }
  const r = el.getBoundingClientRect();
  const pad = 8;
  const block = document.createElement('div'); block.className = 'tour-block';
  const hole = document.createElement('div'); hole.className = 'tour-hole';
  Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
  const tip = document.createElement('div'); tip.className = 'tour-tip'; tip.setAttribute('role', 'dialog');
  const last = tour.i === tour.steps.length - 1;
  tip.innerHTML = `<small>Langkah ${tour.i + 1} dari ${tour.steps.length}</small><h3>${esc(title)}</h3><p>${esc(text)}</p>
    <div class="row"><button class="btn btn-ghost" data-tour="skip">Lewati</button><span style="display:flex;gap:8px">${tour.i ? '<button class="btn btn-secondary" data-tour="back">Kembali</button>' : ''}<button class="btn btn-primary" data-tour="next">${last ? 'Mengerti' : 'Berikutnya'}</button></span></div>`;
  document.body.append(block, hole, tip);
  const tw = 340, th = tip.offsetHeight;
  let x = r.right + 20, y = r.top;
  if (x + tw > innerWidth - 16) x = r.left - tw - 20;
  if (x < 16) { x = Math.min(Math.max(16, r.left), innerWidth - tw - 16); y = r.bottom + 20 + th > innerHeight ? r.top - th - 20 : r.bottom + 20; }
  y = Math.min(Math.max(16, y), innerHeight - th - 16);
  Object.assign(tip.style, { left: x + 'px', top: y + 'px' });
  tip.querySelector('[data-tour="next"]').focus();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tour]');
  if (!b || !tour) return;
  const a = b.dataset.tour;
  if (a === 'skip') endTour();
  else if (a === 'back') { tour.i--; paintTour(); }
  else if (tour.i >= tour.steps.length - 1) endTour();
  else { tour.i++; paintTour(); }
});
addEventListener('resize', () => tour && paintTour());

// ── Events ──────────────────────────────────────────────────────────────────
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const a = b.dataset.act, v = b.dataset.v;
  const f = S.form;
  switch (a) {
    case 'tour': startTour(S.screen); break;
    case 'example': f.topic = v; renderMulai(); break;
    case 'grade': f.grade = v; renderMulai(); break;
    case 'mins': f.minutes = Number(v); renderMulai(); break;
    case 'blank': startTeaching(true); break;
    case 'resume': f.topic = 'Siklus air'; f.grade = 'Kelas 5'; f.minutes = 70; S.lesson = buildLesson('Siklus air', 'Kelas 5', 70); S.lesson.sections.forEach((s) => { s.checked = true; }); S.shown = S.lesson.sections.length; S.busy = false; S.teaching = false; S.log = [{ who: 'ai', text: 'Selamat datang kembali. Semua bagian sudah Anda periksa minggu lalu.' }]; S.current = 0; go('siapkan'); break;
    case 'home': endTour(); go('mulai'); break;
    case 'sel': S.current = Number(b.dataset.i); renderSiapkan(); break;
    case 'check': { const s = S.lesson.sections[S.current]; s.checked = !s.checked; if (s.checked && S.current < S.shown - 1) { S.current++; toast('Diperiksa. Lanjut ke bagian berikutnya.'); } renderSiapkan(); break; }
    case 'simple': { const s = S.lesson.sections[S.current]; snapshot(); s.isSimple = !s.isSimple; renderSiapkan(); break; }
    case 'more-q': snapshot(); addQuestion(); toast('Satu soal ditambahkan.'); renderSiapkan(); break;
    case 'add': toast('Di aplikasi asli, Asisten menanyakan bagian apa yang ingin ditambahkan.'); break;
    case 'say': assistantSay(v); break;
    case 'ai-undo': if (S.aiUndo.length) { S.lesson = JSON.parse(S.aiUndo.pop()); S.log = S.log.filter((m) => m.who !== 'result'); S.log.push({ who: 'ai', text: 'Perubahan terakhir dibatalkan.' }); renderSiapkan(); } break;
    case 'share': toast('Tautan pratinjau untuk rekan guru disalin.'); break;
    case 'teach': if (S.teaching) { go('mengajar'); S.stats.enter = Date.now(); } else startTeaching(false); break;
    case 'back-prep': track(); S.stats.enter = null; S.timer.running = false; go('siapkan'); toast('Pelajaran tetap berjalan. Tekan “Lanjut mengajar” untuk kembali.'); break;
    case 'swap': S.swapped = !S.swapped; S.pop = null; renderMengajar(); toast(S.swapped ? 'Alat tulis sekarang di kanan.' : 'Alat tulis kembali di kiri.'); break;
    // teaching
    case 'tool': if (v === 'pen' && S.tool === 'pen') S.pop = S.pop === 'pens' ? null : 'pens'; else { S.tool = v; S.pop = null; } renderMengajar(); break;
    case 'color': S.color = v; S.tool = 'pen'; renderMengajar(); break;
    case 'width': S.width = Number(v); renderMengajar(); break;
    case 'pop': S.pop = S.pop === v ? null : v; renderMengajar(); if (v === 'ask') setTimeout(() => $('#ask-t')?.focus(), 50); break;
    case 'close-pop': S.pop = null; renderMengajar(); break;
    case 'prev': goto(S.current - 1); break;
    case 'next': goto(S.current + 1); break;
    case 'goto': goto(Number(b.dataset.i)); break;
    case 'undo': undo(); break;
    case 'redo': redoStroke(); break;
    case 'timer': if (!S.timer.total) { S.timer = { left: 300, total: 300, running: true }; } else S.timer.running = !S.timer.running; paintTimer(); toast(S.timer.running ? 'Timer berjalan.' : 'Timer dijeda.'); break;
    case 'timer5': S.timer = { left: 300, total: 300, running: true }; S.pop = null; renderMengajar(); toast('Timer 5 menit dimulai.'); break;
    case 'pick': S.pop = 'pick'; renderMengajar(); break;
    case 'clear': { const id = S.lesson.sections[S.current].id; S.redo[id] = (S.strokes[id] || []).slice().reverse(); S.strokes[id] = []; S.pop = null; renderMengajar(); toast('Coretan dihapus. Tekan Ulangi untuk mengembalikan.'); break; }
    case 'voice': toggleVoice(); break;
    case 'voice-help': S.pop = null; say('Perintah: “Trido, lanjut / kembali / lingkari … / stabilo … / batalkan / timer / kuis / berhenti”.'); break;
    case 'vcmd': runVoice(v); break;
    case 'ai': aiTeach(v); break;
    case 'extra-x': S.extra = null; renderMengajar(); break;
    case 'opt': S.quiz.picked = Number(b.dataset.k); renderMengajar(); break;
    case 'reveal': S.quiz.revealed[S.quiz.i] = true; S.stats.reveals++; renderMengajar(); break;
    case 'q-next': S.quiz.i++; S.quiz.picked = null; renderMengajar(); break;
    case 'q-prev': S.quiz.i--; S.quiz.picked = null; renderMengajar(); break;
    case 'finish': track(); S.teaching = false; S.timer.running = false; stopVoice(); go('ringkasan'); break;
    // summary
    case 'toast': toast(v); break;
    case 'next-lesson': f.topic = /air/i.test(S.lesson.title) ? 'Awan dan cuaca' : S.lesson.title; startPrepare(); break;
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target.dataset.form;
  if (!form) return;
  e.preventDefault();
  if (form === 'start') { S.form.topic = $('#topic').value.trim() || 'Siklus air'; startPrepare(); }
  if (form === 'ask') { const i = $('#ask-in'); assistantSay(i.value); }
  if (form === 'ask-teach') {
    const t = $('#ask-t').value.toLowerCase();
    if (/lingkar|tandai/.test(t)) aiTeach('mark');
    else if (/sederhana|mudah/.test(t)) aiTeach('simple');
    else if (/contoh/.test(t)) aiTeach('example');
    else if (/kuis|soal/.test(t)) aiTeach('quiz');
    else { S.pop = null; renderMengajar(); toast('Di prototipe ini, pakai salah satu tombol di atas. Aplikasi asli memahami permintaan apa pun.'); }
  }
});

// Edits on the Siapkan page go straight into the lesson.
document.addEventListener('input', (e) => {
  if (e.target.id === 'reflect') { S.reflect = e.target.value; return; }
  const el = e.target.closest('[data-edit]');
  if (!el || !S.lesson) return;
  const s = S.lesson.sections[S.current];
  const kind = el.dataset.edit;
  if (kind === 'notes') s.notes = el.value;
  else if (kind === 'title') s.title = el.textContent.trim();
  else if (kind === 'point') (s.isSimple ? s.simple : s.points)[Number(el.dataset.k)] = el.textContent.trim();
});
document.addEventListener('focusout', (e) => {
  if (e.target.closest && e.target.closest('[data-edit="title"]') && S.screen === 'siapkan') {
    const sel = $(`.sec[data-i="${S.current}"] .t span`);
    if (sel) sel.textContent = S.lesson.sections[S.current].title;
  }
});

document.addEventListener('keydown', (e) => {
  if (tour && e.key === 'Escape') { endTour(); return; }
  if (S.screen !== 'mengajar' || e.target.closest('input,textarea,[contenteditable]')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') goto(S.current + 1);
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') goto(S.current - 1);
  if (e.key === 'Escape' && S.pop) { S.pop = null; renderMengajar(); }
});

go('mulai');
