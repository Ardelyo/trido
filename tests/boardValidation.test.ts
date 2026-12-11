import { describe, expect, it } from 'vitest';
import { appProblem, checkInteractiveApp, checkLesson, checkNoteText, checkQuestions, isUnverified, resolveName } from '../services/boardValidation';
import { layoutRows, placeBlock } from '../services/lessonLayout';

const q = (over: Record<string, unknown> = {}) => ({ question: 'Apa ibu kota Indonesia?', options: ['Jakarta', 'Bandung', 'Medan', 'Surabaya'], correctIndex: 0, explanation: 'Jakarta adalah ibu kota negara.', ...over });

describe('quiz question contract', () => {
  it('accepts a well-formed question', () => {
    const r = checkQuestions([q()]);
    expect(r.ok).toBe(true);
  });

  it('keeps the explanation, the hint and why each option is wrong', () => {
    const r = checkQuestions([q({ hint: ' Pulau Jawa. ', why: ['', 'Ibu kota provinsi.', 'Ada di Sumatra.', '', 'lebih'] })]);
    expect(r.ok && r.value[0]).toMatchObject({ explanation: 'Jakarta adalah ibu kota negara.', hint: 'Pulau Jawa.', why: ['', 'Ibu kota provinsi.', 'Ada di Sumatra.', ''] });
  });

  it('leaves out an empty hint and why', () => {
    const r = checkQuestions([q({ hint: ' ', why: ['', ''] })]);
    expect(r.ok && Object.keys(r.value[0]).sort()).toEqual(['correctIndex', 'explanation', 'options', 'question']);
  });

  it.each([
    ['no explanation', [q(), q({ question: 'Kedua', explanation: ' ' })], /Question 2 has no explanation/],
    ['no questions', [], /at least one/],
    ['empty text', [q({ question: ' ' })], /Question 1 has no text/],
    ['too few options', [q({ options: ['A', 'B'] })], /3 to 6/],
    ['empty option', [q({ options: ['A', '', 'C'] })], /non-empty/],
    ['too many options', [q({ options: ['1', '2', '3', '4', '5', '6', '7'] })], /3 to 6/],
    ['identical options', [q({ options: ['Jakarta', ' jakarta ', 'Medan'] })], /identical/],
    ['index out of range', [q({ correctIndex: 4 })], /correctIndex 4 does not point/],
    ['negative index', [q({ correctIndex: -1 })], /correctIndex -1/],
    ['fractional index', [q({ correctIndex: 1.5 })], /correctIndex 1.5/],
    ['text index', [q({ correctIndex: 'A' })], /correctIndex A/],
    ['repeated question', [q(), q({ question: 'apa ibu kota  indonesia?' })], /Question 2 repeats/],
  ])('refuses %s and names the problem', (_name, input, message) => {
    const r = checkQuestions(input);
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(r.reason).toMatch(message as RegExp);
      expect(r.field).toBe('questions');
    }
  });

  it('names the question number of the first bad one', () => {
    const r = checkQuestions([q(), q({ question: 'Kedua', correctIndex: 9 })]);
    expect(r.ok === false && r.reason).toMatch(/Question 2/);
  });

  it('is safe with junk input', () => {
    expect(checkQuestions(null).ok).toBe(false);
    expect(checkQuestions('x').ok).toBe(false);
    expect(checkQuestions([null]).ok).toBe(false);
  });
});

describe('note text contract', () => {
  it('accepts plain Markdown with citations that have sources', () => {
    expect(checkNoteText('## Gunung api\n\nMagma keluar [1] lewat kawah [2].', 2).ok).toBe(true);
    expect(checkNoteText('Tanpa sitasi.', 0).ok).toBe(true);
    expect(checkNoteText('Tautan [teks](https://x.id) bukan sitasi.', 0).ok).toBe(true);
  });

  it('refuses [n] with no sources, or beyond the sources given', () => {
    const none = checkNoteText('Fakta [1].', 0);
    expect(none.ok === false && none.reason).toMatch(/passes no sources/);
    const beyond = checkNoteText('Fakta [3].', 2);
    expect(beyond.ok === false && beyond.reason).toMatch(/only 2 sources were passed/);
    expect(checkNoteText('Fakta [0].', 2).ok).toBe(false);
  });

  it.each([
    '<script>alert(1)</script>',
    'a <iframe src="x"></iframe>',
    '[klik](javascript:alert(1))',
    '<img src=x onerror=alert(1)>',
  ])('refuses active content: %s', (md) => {
    const r = checkNoteText(md, 0);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.field).toBe('markdown');
  });
});

const phase = (id: string, over: Record<string, unknown> = {}) => ({ phase: id, title: `T ${id}`, minutes: 20, markdown: `## ${id}\n- isi`, ...over });
const lesson = (over: Record<string, unknown> = {}) => ({
  title: 'Gunung api', grade: 'Kelas 5', minutes: 60,
  phases: [phase('memahami'), phase('mengaplikasi'), phase('merefleksi')],
  ...over,
});

describe('lesson contract', () => {
  it('accepts three phases that add up, and puts them in teaching order', () => {
    const r = checkLesson(lesson({ phases: [phase('merefleksi'), phase('memahami'), phase('mengaplikasi')] }), 0);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.phases.map((p) => p.label)).toEqual(['Memahami', 'Mengaplikasi', 'Merefleksi']);
      expect(r.value.minutes).toBe(60);
    }
  });

  it('takes the total from the phases when none is given', () => {
    const r = checkLesson(lesson({ minutes: undefined }), 0);
    expect(r.ok && r.value.minutes).toBe(60);
  });

  it.each([
    ['no title', lesson({ title: ' ' }), /needs a title/],
    ['a missing phase', lesson({ phases: [phase('memahami'), phase('mengaplikasi')] }), /missing: merefleksi/],
    ['a repeated phase', lesson({ phases: [phase('memahami'), phase('memahami'), phase('merefleksi')] }), /appears twice/],
    ['an unknown phase', lesson({ phases: [phase('memahami'), phase('mengaplikasi'), phase('menutup')] }), /Unknown phase "menutup"/],
    ['an empty card', lesson({ phases: [phase('memahami', { markdown: ' ' }), phase('mengaplikasi'), phase('merefleksi')] }), /memahami card has no text/],
    ['fractional minutes', lesson({ phases: [phase('memahami', { minutes: 2.5 }), phase('mengaplikasi'), phase('merefleksi')] }), /whole minutes/],
    ['minutes that do not add up', lesson({ minutes: 90 }), /add up to 60 minutes but the lesson says 90/],
    ['a citation without sources', lesson({ phases: [phase('memahami', { markdown: 'Fakta [1].' }), phase('mengaplikasi'), phase('merefleksi')] }), /In memahami: .*passes no sources/],
    ['active content', lesson({ phases: [phase('memahami', { markdown: '<script>x()</script>' }), phase('mengaplikasi'), phase('merefleksi')] }), /HTML or script/],
    ['a bad quiz', lesson({ quiz: [{ question: 'Q?', options: ['a', 'b'], correctIndex: 0 }] }), /In the quiz: .*3 to 6/],
  ])('refuses %s', (_name, input, message) => {
    const r = checkLesson(input, 0);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.reason).toMatch(message as RegExp);
  });

  it('is safe with junk', () => {
    expect(checkLesson(null, 0).ok).toBe(false);
    expect(checkLesson('x', 0).ok).toBe(false);
    expect(checkLesson({ title: 'a', phases: 'no' }, 0).ok).toBe(false);
  });

  it('marks factual cards without a source, and only those', () => {
    const r = checkLesson(lesson({
      phases: [
        phase('memahami', { markdown: 'Magma keluar lewat kawah [1].' }),
        phase('mengaplikasi', { markdown: 'Fakta tanpa sumber.' }),
        phase('merefleksi', { markdown: 'Apa yang kamu pelajari?', facts: false }),
      ],
    }), 1);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.phases.map((p) => isUnverified(p.markdown, 0, p.facts))).toEqual([false, true, false]);
    }
  });
});

describe('unverified mark', () => {
  it('needs facts, no citation and no sources', () => {
    expect(isUnverified('Bumi bulat.', 0, true)).toBe(true);
    expect(isUnverified('Bumi bulat [1].', 1, true)).toBe(false);
    expect(isUnverified('Bumi bulat.', 2, true)).toBe(false);
    expect(isUnverified('Apa kabar?', 0, false)).toBe(false);
    expect(isUnverified('[teks](https://x.id) saja', 0, true)).toBe(true);
  });
});

describe('lesson layout', () => {
  it('puts three cards in a row and the fourth below, in reading order', () => {
    const sizes = [{ w: 500, h: 600 }, { w: 500, h: 700 }, { w: 500, h: 500 }, { w: 540, h: 620 }];
    const l = layoutRows(sizes, 3, 40);
    expect(l.corners).toEqual([{ x: 0, y: 0 }, { x: 540, y: 0 }, { x: 1080, y: 0 }, { x: 0, y: 740 }]);
    expect(l.width).toBe(1580);
    expect(l.height).toBe(740 + 620);
  });

  it('never overlaps cards', () => {
    const sizes = Array.from({ length: 7 }, (_, i) => ({ w: 400 + i * 20, h: 300 + i * 30 }));
    const l = layoutRows(sizes, 3, 40);
    for (let i = 0; i < sizes.length; i++) for (let j = i + 1; j < sizes.length; j++) {
      const a = { ...l.corners[i], ...sizes[i] }; const b = { ...l.corners[j], ...sizes[j] };
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(apart).toBe(true);
    }
  });

  it('handles no cards', () => {
    expect(layoutRows([], 3)).toEqual({ corners: [], width: 0, height: 0 });
  });

  it('centres the block on an empty board and sits beside existing cards otherwise', () => {
    const view = { x: 0, y: 0, w: 2000, h: 1200 };
    expect(placeBlock({ w: 1000, h: 400 }, [], view)).toEqual({ x: 500, y: 400 });
    expect(placeBlock({ w: 3000, h: 400 }, [], view)).toEqual({ x: 28, y: 400 });
    expect(placeBlock({ w: 1000, h: 400 }, [{ x: 100, y: 200, w: 500, h: 300 }, { x: 700, y: 150, w: 400, h: 300 }], view)).toEqual({ x: 1148, y: 150 });
    expect(placeBlock({ w: 10, h: 10 }, [], null)).toEqual({ x: 0, y: 0 });
  });
});

describe('resolveName', () => {
  const roll = ['Ani Lestari', 'Ani', 'Budi Santoso', 'Citra'];
  it('prefers an exact name over a longer one that contains it', () => {
    expect(resolveName(roll, 'Ani', 'student')).toEqual({ name: 'Ani' });
    expect(resolveName(roll, '  ani ', 'student')).toEqual({ name: 'Ani' });
  });
  it('accepts a part of exactly one name', () => {
    expect(resolveName(roll, 'budi', 'student')).toEqual({ name: 'Budi Santoso' });
  });
  it('refuses a part of several names and lists them', () => {
    const r = resolveName(['Budi Santoso', 'Budi Hartono'], 'budi', 'student');
    expect(r).toHaveProperty('error');
    expect((r as { error: string }).error).toMatch(/Budi Santoso, Budi Hartono/);
  });
  it('refuses a name that is not on the card and says who is', () => {
    const r = resolveName(roll, 'Zorro', 'student') as { error: string };
    expect(r.error).toMatch(/No student called "Zorro"/);
    expect(r.error).toMatch(/Citra/);
  });
  it('refuses a single letter that would match by accident', () => {
    expect(resolveName(['Budi', 'Citra'], 'z', 'student')).toHaveProperty('error');
    expect(resolveName(['Ani', 'Budi', 'Citra'], 'a', 'student')).toHaveProperty('error');
  });
  it('refuses an empty name and an empty list', () => {
    expect(resolveName(roll, '', 'team')).toHaveProperty('error');
    expect((resolveName([], 'Elang', 'team') as { error: string }).error).toMatch(/none yet/);
  });
});

describe('interactive app contract', () => {
  it('accepts an app and trims it', () => {
    const r = checkInteractiveApp({ title: ' Ayunan ', html: ' <canvas id="c"></canvas> ', js: ' draw() ' });
    expect(r).toEqual({ ok: true, value: { title: 'Ayunan', html: '<canvas id="c"></canvas>', css: '', js: 'draw()' } });
  });

  it('accepts code with no markup (a canvas-only simulation) and gives it a default title', () => {
    const r = checkInteractiveApp({ js: 'document.body.append("x")' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.title).toBe('Aplikasi Interaktif');
  });

  it('accepts an inline script in the markup', () => {
    expect(checkInteractiveApp({ html: '<button id="b">Mulai</button><script>draw()</script>' }).ok).toBe(true);
  });

  it('refuses an app with no code and says what is missing', () => {
    const r = checkInteractiveApp({ title: 'Kosong', html: '  ', js: '' });
    expect(r).toMatchObject({ ok: false, field: 'html' });
  });

  it('refuses an app over 40,000 characters in total', () => {
    const r = checkInteractiveApp({ html: 'a'.repeat(20_000), css: 'b'.repeat(10_000), js: 'c'.repeat(10_001) });
    expect(r).toMatchObject({ ok: false, field: 'html' });
    if (r.ok === false) expect(r.reason).toMatch(/40,000/);
  });

  it.each([
    ['a remote script tag', { html: '<script src="https://x.example/a.js"></script>' }, 'html'],
    ['a remote script tag in capitals with spaces', { html: '<SCRIPT SRC = "a.js"></SCRIPT>' }, 'html'],
    ['a stylesheet link', { html: '<link rel="stylesheet" href="https://x.example/a.css">' }, 'html'],
    ['an iframe', { html: '<iframe src="https://x.example"></iframe>' }, 'html'],
    ['a css import', { html: '<p>a</p>', css: '@import url( "https://x.example/a.css" );' }, 'css'],
    ['fetch with a space before the bracket', { js: "fetch ('https://x.example')" }, 'js'],
    ['XMLHttpRequest', { js: 'const r = new XMLHttpRequest();' }, 'js'],
    ['WebSocket', { js: "new WebSocket('wss://x.example')" }, 'js'],
    ['EventSource', { js: "new EventSource('/s')" }, 'js'],
    ['sendBeacon', { js: "navigator.sendBeacon('u', 'd')" }, 'js'],
    ['dynamic import', { js: "import('https://x.example/m.js')" }, 'js'],
    ['fetch inside an inline script in the markup', { html: '<script>fetch("https://x.example")</script>' }, 'html'],
  ])('refuses %s as not self-contained', (_name, input, field) => {
    const r = checkInteractiveApp(input as any);
    expect(r).toMatchObject({ ok: false, field });
    if (r.ok === false) expect(r.reason).toMatch(/self-contained/);
  });
});

describe('checkInteractiveApp: reaching outside the card, and code that cannot run', () => {
  it.each([
    ['an image beacon', { js: "new Image().src='https://x.example/a'" }, 'js'],
    ['a remote image', { html: '<img src="https://x.example/a.png">' }, 'html'],
    ['a protocol-relative image', { html: "<img src='//x.example/a.png'>" }, 'html'],
    ['a remote css url', { html: '<p>a</p>', css: "p{background:url('https://x.example/a.png')}" }, 'css'],
    ['fetch.call', { js: "fetch.call(window,'https://x.example')" }, 'js'],
    ['changing location.href', { js: "location.href='https://x.example'" }, 'js'],
    ['window.location', { js: "window.location = 'https://x.example'" }, 'js'],
    ['window.open', { js: "window.open('https://x.example')" }, 'js'],
    ['a meta refresh', { html: '<meta http-equiv="refresh" content="0;url=https://x.example">' }, 'html'],
    ['a form that posts away', { html: '<form action="https://x.example"><input></form>' }, 'html'],
    ['a peer connection', { js: 'new RTCPeerConnection({})' }, 'js'],
    ['a handler that calls out', { html: `<button onclick="fetch('/x')">a</button>` }, 'html'],
    ['js that does not parse', { js: 'function draw( { oops' }, 'js'],
    ['an inline script that does not parse', { html: '<p>a</p><script>let = ;</script>' }, 'html'],
  ])('refuses %s', (_name, input, field) => {
    const r = checkInteractiveApp(input as any);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.field).toBe(field);
  });

  it('says what does not parse', () => {
    const r = checkInteractiveApp({ js: 'function draw( { oops' });
    expect(r.ok === false && r.reason).toMatch(/does not parse/i);
  });

  it.each([
    ['the word WebSocket in a lesson', { js: "document.body.textContent = 'Apa itu WebSocket?'" }],
    ['a variable called location', { js: "const location = 'sawah'; document.body.textContent = location" }],
    ['location.reload', { js: "function ulang(){ location.reload() }" }],
    ['an inline data image', { html: '<img src="data:image/png;base64,AAAA">' }],
    ['a JSON data script', { html: '<script type="application/json">{"a":1}</script><p>a</p>' }],
    ['a module script', { html: '<p>a</p><script type="module">export const a = 1</script>' }],
    ['a plain https address shown as text', { html: '<p>Sumber: https://id.wikipedia.org</p>' }],
  ])('accepts %s', (_name, input) => {
    expect(checkInteractiveApp(input as any).ok).toBe(true);
  });
});

describe('appProblem: widgets placed without an agent receipt', () => {
  it('names the problem of a broken app, whatever its widget type or config shape', () => {
    const broken = { title: 'A', js: 'function (' };
    for (const componentType of ['INTERACTIVE_APP', 'STEM_SIMULATION', 'APP_BUILDER']) {
      expect(appProblem({ componentType, config: broken })).toMatch(/does not parse/);
    }
    expect(appProblem({ componentType: 'INTERACTIVE_APP', config: JSON.stringify(broken) })).toMatch(/does not parse/);
  });

  it('is silent about good apps and about other widgets', () => {
    expect(appProblem({ componentType: 'INTERACTIVE_APP', config: { html: '<p>a</p>' } })).toBeNull();
    expect(appProblem({ componentType: 'TIMER', config: {} })).toBeNull();
  });
});
