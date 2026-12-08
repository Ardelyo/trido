// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  exportMindmapToMermaid,
  exportMindmapAsMarkdown,
  getBoardContentBoundingBox,
  printHtmlInHiddenFrame,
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
