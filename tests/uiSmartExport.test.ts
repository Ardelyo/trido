// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  exportMindmapToMermaid,
  exportMindmapAsMarkdown,
  getBoardContentBoundingBox,
  printHtmlInHiddenFrame,
  buildQuizWorksheet,
  exportQuizToGIFT,
  exportQuizToQuizizzCSV,
} from '../utils/smartExport';

const nodes: any[] = [
  { text: 'Fotosintesis', parentNodeText: undefined },
  { text: 'Fotosintesis', parentNodeText: 'Fotosintesis' }, // same text as its ancestor
  { text: 'Klorofil', parentNodeText: 'Fotosintesis' },
];

describe('smartExport mindmap recursion', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exportMindmapToMermaid terminates on same-text ancestor', () => {
    const mmd = exportMindmapToMermaid(nodes);
    expect(mmd.startsWith('mindmap')).toBe(true);
    expect(mmd).toContain('Klorofil');
  });

  it('exportMindmapAsMarkdown terminates on same-text ancestor', async () => {
    let captured: Blob | null = null;
    (URL as any).createObjectURL = vi.fn((b: Blob) => { captured = b; return 'blob:x'; });
    (URL as any).revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    exportMindmapAsMarkdown(nodes);
    expect(captured).not.toBeNull();
    const text = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(captured as unknown as Blob);
    });
    expect(text).toContain('Klorofil');
    expect(text.split('\n').length).toBeLessThan(20);
  });
});

describe('getBoardContentBoundingBox', () => {
  it('keeps content at negative coordinates', () => {
    const canvas = {
      getObjects: () => [{ id: 'a', visible: true, getBoundingRect: () => ({ left: -500, top: -300, width: 100, height: 100 }) }],
    };
    const b = getBoardContentBoundingBox(canvas, {});
    // content spans x -500..-400, y -300..-200; min-size box is centred on it
    expect(b.left).toBe(-650);
    expect(b.top).toBe(-400);
    expect(b.left + b.width / 2).toBe(-450);
    expect(b.top + b.height / 2).toBe(-250);
  });
});

describe('printHtmlInHiddenFrame', () => {
  it('uses an iframe (not window.open) and returns true', () => {
    const open = vi.spyOn(window, 'open');
    expect(printHtmlInHiddenFrame('<html><body>x</body></html>', 100000)).toBe(true);
    expect(document.querySelector('iframe')).not.toBeNull();
    expect(open).not.toHaveBeenCalled();
    document.querySelectorAll('iframe').forEach(f => f.remove());
  });
});

describe('quiz export', () => {
  const quiz = {
    type: 'QUIZ_APP',
    config: {
      title: 'Siklus air',
      questions: [
        { question: 'Air menjadi uap?', options: ['Penguapan', 'Hujan', 'Embun'], correctIndex: 0, explanation: 'Karena panas.', why: ['', 'Itu air turun.', ''] },
        { question: 'Awan {terbentuk} dari?', options: ['Debu', 'Uap = air', 'Asap'], correctIndex: 1 },
        { question: 'Pendapatmu?', options: ['Setuju', 'Tidak'] },
        { type: 'essay', question: 'Mengapa hujan?', expectedAnswer: 'Uap mengembun.' },
      ],
    },
  };
  const match = { type: 'QUIZ_DRAG_MATCH', config: { pairs: [{ left: 'Evaporasi', right: 'menguap' }, { left: 'Kondensasi', right: 'mengembun' }] } };
  const truth = { type: 'QUIZ_TRUE_FALSE', config: { statement: 'Es mengapung.', isTrue: true, explanation: 'Massa jenisnya kecil.' } };

  it('prints every question with a teacher key, and needs no internet', () => {
    const html = buildQuizWorksheet(quiz)!;
    for (const text of ['Air menjadi uap?', 'Awan {terbentuk} dari?', 'Pendapatmu?', 'Mengapa hujan?', 'Soal 4', 'Karena panas.', 'Uap mengembun.', 'Kunci belum diisi']) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('Jelaskan materi terkait');
  });

  it('prints a matching exercise with its partners mixed', () => {
    const html = buildQuizWorksheet(match)!;
    for (const text of ['Evaporasi', 'Kondensasi', 'menguap', 'mengembun']) expect(html).toContain(text);
  });

  it('prints nothing for a card without questions', () => {
    expect(buildQuizWorksheet({ type: 'QUIZ_APP', config: {} })).toBeNull();
  });

  it('writes every question to GIFT, escaped, with reasons', () => {
    const gift = exportQuizToGIFT([quiz, truth, match]);
    expect(gift).toContain('=Penguapan');
    expect(gift).toContain('~Hujan#Itu air turun.');
    expect(gift).toContain('####Karena panas.');
    expect(gift).toContain('Awan \\{terbentuk\\} dari?');
    expect(gift).toContain('=Uap \\= air');
    expect(gift).toContain('{TRUE####Massa jenisnya kecil.}');
    expect(gift).toContain('=Evaporasi -> menguap');
    expect(gift).toContain('Mengapa hujan? {}');
    // No key: an open question, never a made-up right answer.
    expect(gift).toMatch(/Pendapatmu\? \(Setuju \/ Tidak\) \{\}/);
  });

  it('writes every choice question to CSV and leaves a missing key empty', () => {
    const rows = exportQuizToQuizizzCSV([quiz, truth]).trim().split('\n');
    expect(rows).toHaveLength(5);
    expect(rows[1].endsWith(',1,30')).toBe(true);
    expect(rows[2].endsWith(',2,30')).toBe(true);
    expect(rows[3].endsWith(',,30')).toBe(true);
    expect(rows[4]).toContain('"Benar","Salah"');
  });
});

