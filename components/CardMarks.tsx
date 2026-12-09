import React, { useLayoutEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { CardMark, MarkStyle } from '../types';
import { normalizeText } from '../services/boardTargets';
import { IconButton } from './ui/Button';

/** The first place the phrase appears in the card's text, even across bold or line breaks. */
export function findRange(root: HTMLElement, phrase: string): Range | null {
  const wanted = normalizeText(phrase);
  if (!wanted) return null;
  let flat = '';
  const at: { node: Text; offset: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest('style, script')) continue;
    const value = node.nodeValue ?? '';
    for (let i = 0; i < value.length; i++) {
      const plain = value[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      if (/^[\p{L}\p{N}]+$/u.test(plain)) {
        for (const ch of plain) { flat += ch; at.push({ node, offset: i }); }
      } else if (plain && flat && !flat.endsWith(' ')) {
        flat += ' ';
        at.push({ node, offset: i });
      }
    }
  }
  const start = flat.indexOf(wanted);
  if (start < 0) return null;
  const first = at[start];
  const last = at[start + wanted.length - 1];
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}

interface Box { left: number; top: number; width: number; height: number }

const WHOLE: Record<MarkStyle, string> = {
  highlight: 'inset-0 bg-sun/25',
  underline: 'left-3 right-3 bottom-2 border-b-4 border-trido',
  circle: 'inset-1 border-4 border-trido rounded-sheet',
};

const ON_TEXT: Record<MarkStyle, string> = {
  highlight: 'bg-sun/45 mix-blend-multiply rounded-sm',
  underline: 'border-b-[3px] border-trido',
  circle: 'border-[3px] border-trido',
};

/** A circle needs air around the words; the other styles sit on them. */
const pad = (style: MarkStyle, b: Box): Box =>
  style === 'circle' ? { left: b.left - 10, top: b.top - 6, width: b.width + 20, height: b.height + 12 } : b;

interface CardMarksProps {
  /** The card body the marks point into. The marks must be a sibling of it. */
  content: React.RefObject<HTMLElement | null>;
  marks: CardMark[];
  onRemove: (id: string) => void;
}

export const CardMarks: React.FC<CardMarksProps> = ({ content, marks, onRemove }) => {
  const [boxes, setBoxes] = useState<Record<string, Box[]>>({});

  useLayoutEffect(() => {
    const root = content.current;
    if (!root || !marks.some((m) => m.text)) { setBoxes({}); return; }
    let frame = 0;
    const measure = () => {
      const origin = (root.offsetParent ?? root.parentElement ?? root).getBoundingClientRect();
      // Cards are drawn with the board's zoom, so screen pixels are scaled back to card pixels.
      const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
      const next: Record<string, Box[]> = {};
      for (const mark of marks) {
        const range = mark.text ? findRange(root, mark.text) : null;
        if (!range) continue;
        next[mark.id] = Array.from(range.getClientRects()).map((r) => pad(mark.style, {
          left: (r.left - origin.left) / scale,
          top: (r.top - origin.top) / scale,
          width: r.width / scale,
          height: r.height / scale,
        }));
      }
      setBoxes(next);
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    measure();
    later();
    const mutations = new MutationObserver(later);
    mutations.observe(root, { childList: true, subtree: true, characterData: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    sizes?.observe(root);
    window.addEventListener('scroll', later, true);
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      sizes?.disconnect();
      window.removeEventListener('scroll', later, true);
    };
  }, [content, marks]);

  return (
    <>
      {marks.map((mark) => {
        if (!mark.text) {
          return (
            <React.Fragment key={mark.id}>
              <div data-mark={mark.style} className={`absolute pointer-events-none z-30 ${WHOLE[mark.style]}`} />
              <IconButton
                label="Hapus tanda"
                variant="secondary"
                icon={<X size={16} />}
                onClick={() => onRemove(mark.id)}
                className="absolute top-2 right-2 z-30 exclude-export"
              />
            </React.Fragment>
          );
        }
        return (boxes[mark.id] ?? []).map((box, i) => (
          <div
            key={`${mark.id}-${i}`}
            data-mark={mark.style}
            role="button"
            tabIndex={0}
            aria-label="Hapus tanda"
            title="Ketuk untuk menghapus tanda"
            onClick={() => onRemove(mark.id)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRemove(mark.id); } }}
            className={`absolute z-30 cursor-pointer ${ON_TEXT[mark.style]}`}
            // A true ellipse around the words, which no radius token draws.
            style={mark.style === 'circle' ? { ...box, borderRadius: '50%' } : box}
          />
        ));
      })}
    </>
  );
};
