/**
 * Lays a group of cards out in reading order, left to right and top to bottom, so a lesson lands
 * on the board as one tidy block instead of cards dropped wherever there happened to be room.
 */

export interface Size { w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }

/**
 * Arrange cards in rows.
 *
 * :param sizes: Each card's width and height, in reading order.
 * :param perRow: Cards per row.
 * :param gap: Space between cards.
 * :return: Each card's top-left corner relative to the block, and the block's size.
 */
export function layoutRows(sizes: Size[], perRow: number, gap = 40): { corners: Array<{ x: number; y: number }>; width: number; height: number } {
  const corners: Array<{ x: number; y: number }> = [];
  let y = 0;
  let width = 0;
  for (let start = 0; start < sizes.length; start += perRow) {
    const row = sizes.slice(start, start + perRow);
    let x = 0;
    for (const s of row) { corners.push({ x, y }); x += s.w + gap; }
    width = Math.max(width, x - gap);
    y += Math.max(...row.map((s) => s.h)) + gap;
  }
  return { corners, width, height: Math.max(0, y - gap) };
}

/**
 * Pick where the block goes: centred in the visible board when it is empty, otherwise beside
 * everything already there (never on top of a card).
 *
 * :param block: The block's size.
 * :param existing: Boxes already on the board.
 * :param view: The visible part of the board, when known.
 * :return: The block's top-left corner.
 */
export function placeBlock(block: Size, existing: Box[], view: Box | null): { x: number; y: number } {
  if (existing.length) {
    const right = Math.max(...existing.map((b) => b.x + b.w));
    const top = Math.min(...existing.map((b) => b.y));
    return { x: Math.round(right + 48), y: Math.round(top) };
  }
  if (!view) return { x: 0, y: 0 };
  const m = 28;
  return {
    x: Math.round(block.w + 2 * m >= view.w ? view.x + m : view.x + (view.w - block.w) / 2),
    y: Math.round(block.h + 2 * m >= view.h ? view.y + m : view.y + (view.h - block.h) / 2),
  };
}
