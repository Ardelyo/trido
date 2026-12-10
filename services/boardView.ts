/**
 * Where the board can actually be seen, and how to show what the agent just made.
 *
 * Parts of the board sit under the Asisten drawer, the tool rail on the left and the bottom bar.
 * Cards placed there, or a view fitted to the full canvas, end up hidden (seen in the UI audit:
 * a quiz under the drawer, the "N perubahan" bar over a mind map). These helpers work in the
 * uncovered part only, and never shrink the view below a readable zoom.
 */

export interface Insets { left: number; right: number; top: number; bottom: number }
export interface Box { left: number; top: number; width: number; height: number }

/** Space always taken by the tool rail (left) and the bottom bar, in screen pixels. */
const BASE: Insets = { left: 88, right: 24, top: 24, bottom: 112 };

/**
 * Screen pixels hidden on each side of the board element.
 * Any element marked data-board-cover="right|left|top|bottom" (the Asisten drawer, the result bar)
 * widens that side by how far it overlaps the board.
 */
export function coverInsets(board: { getBoundingClientRect(): DOMRect } | null | undefined, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): Insets {
  const ins = { ...BASE };
  if (!board || !doc) return ins;
  const b = board.getBoundingClientRect();
  doc.querySelectorAll<HTMLElement>('[data-board-cover]').forEach((el) => {
    // Inside another cover (the result bar in the drawer): the outer one already counts.
    if (el.parentElement?.closest('[data-board-cover]')) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const side = el.dataset.boardCover;
    if (side === 'right') ins.right = Math.max(ins.right, b.right - r.left + 16);
    else if (side === 'left') ins.left = Math.max(ins.left, r.right - b.left + 16);
    else if (side === 'bottom') ins.bottom = Math.max(ins.bottom, b.bottom - r.top + 16);
    else if (side === 'top') ins.top = Math.max(ins.top, r.bottom - b.top + 16);
  });
  // Never leave less than a usable strip (a phone with the drawer open covers almost everything).
  const minW = Math.min(240, b.width * 0.5);
  const minH = Math.min(200, b.height * 0.5);
  if (b.width - ins.left - ins.right < minW) { ins.right = Math.max(0, b.width - ins.left - minW); }
  if (b.width - ins.left - ins.right < minW) { ins.left = Math.max(0, b.width - minW); ins.right = 0; }
  if (b.height - ins.top - ins.bottom < minH) { ins.bottom = Math.max(0, b.height - ins.top - minH); }
  return ins;
}

/** The smallest zoom the agent may leave the board at: readable from a desk, or from the back of the room in Kelas mode. */
export function minReadableZoom(kelas: boolean): number {
  return kelas ? 1 : 0.8;
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const l = Math.min(...boxes.map((b) => b.left));
  const t = Math.min(...boxes.map((b) => b.top));
  const r = Math.max(...boxes.map((b) => b.left + b.width));
  const btm = Math.max(...boxes.map((b) => b.top + b.height));
  return { left: l, top: t, width: r - l, height: btm - t };
}

/** The top-most card, and the left-most of those that share its row. */
function readingFirst(boxes: Box[]): Box {
  const top = Math.min(...boxes.map((b) => b.top));
  // Cards of one row are centred on each other, so their tops differ by less than half a card.
  const row = boxes.filter((b) => b.top < top + b.height / 2);
  return row.reduce((a, b) => (b.left < a.left ? b : a));
}

/**
 * The view that shows `all` in the uncovered area, or, when that would go below the readable zoom,
 * the newest cards (`fresh`), and if even they do not fit, the first of them in reading order, so a
 * new lesson opens on its first phase and not on its closing quiz.
 */
export function readableFit(
  all: Box[], fresh: Box[], viewW: number, viewH: number, ins: Insets, kelas: boolean,
): { zoom: number; transform: [number, number, number, number, number, number]; shown: 'all' | 'fresh' | 'first' } | null {
  const availW = Math.max(1, viewW - ins.left - ins.right);
  const availH = Math.max(1, viewH - ins.top - ins.bottom);
  const minZ = minReadableZoom(kelas);
  const maxZ = kelas ? 1.25 : 1;
  const zoomFor = (b: Box) => Math.min(maxZ, availW / Math.max(1, b.width), availH / Math.max(1, b.height));

  const candidates: Array<['all' | 'fresh' | 'first', Box | null]> = [
    ['all', unionBox(all)],
    ['fresh', unionBox(fresh)],
    ['first', fresh.length ? readingFirst(fresh) : all.length ? all[all.length - 1] : null],
  ];
  for (const [shown, box] of candidates) {
    if (!box) continue;
    const z = zoomFor(box);
    if (z >= minZ || shown === 'first') {
      const zoom = Math.max(z, minZ);
      const cx = box.left + box.width / 2;
      let tx = ins.left + availW / 2 - cx * zoom;
      let ty = ins.top + availH / 2 - (box.top + box.height / 2) * zoom;
      // Too big at the readable zoom: show it from its top-left corner so the title is visible.
      if (box.width * zoom > availW) tx = ins.left - box.left * zoom;
      if (box.height * zoom > availH) ty = ins.top - box.top * zoom;
      return { zoom, transform: [zoom, 0, 0, zoom, tx, ty], shown };
    }
  }
  return null;
}
