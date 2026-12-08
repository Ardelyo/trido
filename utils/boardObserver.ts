/**
 * Board observer: measures the whiteboard after an AI turn so the model can repair layout problems.
 *
 * Pure geometry on axis-aligned boxes (fabric objects + DOM widgets). The only DOM access is the optional
 * `collectWidgetProbes` helper, which reads attributes/markup that the widgets already render:
 *   - the widget host `[data-widget-host="<id>"]` (set in components/DomOverlay.tsx),
 *   - an explicit `[data-render-error]` marker if a widget ever sets one,
 *   - the existing Mermaid failure panel text ("Gagal merender diagram ...").
 * Markmap only logs to the console on failure (no DOM signal), so Markmap render errors cannot be detected;
 * a Markmap widget that rendered nothing is still reported as `empty_render`.
 */

export type BoardIssueKind = 'overlap' | 'off_viewport' | 'clipped' | 'empty_render' | 'too_small';
export type BoardIssueSeverity = 'low' | 'medium' | 'high';

export interface BoardIssue {
  kind: BoardIssueKind;
  ids: string[];
  detail: string;
  severity: BoardIssueSeverity;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface BoardBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** [left, top, width, height, anchorX, anchorY] (anchor = what `drag_element` toX/toY would set). */
export type BoxTuple = [number, number, number, number, number, number];

export interface BoardObservationResult {
  issues: BoardIssue[];
  summary: { objectCount: number; widgetCount: number; bounds: BoardBounds | null };
  /** Geometry of every observed item (used to build the compact prompt payload). */
  boxes: Record<string, BoxTuple>;
}

/** What the DOM says about one widget (see `collectWidgetProbes`). */
export interface WidgetProbe {
  /** The widget host element exists in the document. */
  mounted: boolean;
  /** Visible content (text, svg, canvas, image...) was rendered inside the host. */
  rendered: boolean;
  /** The widget shows its own render-failure state. */
  hasError: boolean;
}

export interface ViewportRect {
  /** World-space left/top of the visible area (`x`/`y` accepted as aliases). */
  left?: number;
  top?: number;
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface ObserveOptions {
  /** When given, only items with an id in this set can be the subject of an issue (ids created by the AI turn). */
  focusIds?: Iterable<string> | null;
  probes?: Record<string, WidgetProbe>;
}

export type CanvasLike = { getObjects: () => any[] } | any[] | null | undefined;
export type DomElementLike = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  scaleX?: number;
  scaleY?: number;
  componentType?: string;
};

interface Item {
  id: string;
  isWidget: boolean;
  isText: boolean;
  type: string;
  box: Box;
  anchor: { x: number; y: number };
}

const CONNECTOR_TYPES = new Set(['path', 'line', 'polyline']);
const CONNECTOR_ID = /^(path_|arrow_|conn_|connector_|line_)/i;
const TEXT_TYPES = new Set(['text', 'i-text', 'textbox']);
/** Widget kinds whose body is expected to render visible content on their own. */
const CONTENT_WIDGETS = new Set(['MERMAID_DIAGRAM', 'MARKMAP_MINDMAP']);

const OVERLAP_MIN_AREA_PX = 100;
const WIDGET_MIN_W = 140;
const WIDGET_MIN_H = 90;
const SHAPE_MIN_SIDE = 10;
const MAX_ITEMS = 500;
const MAX_ISSUES = 30;
const CLIPPED_VISIBLE_RATIO = 0.85;
const CONTAIN_TOLERANCE = 2;

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const area = (b: Box): number => Math.max(0, b.width) * Math.max(0, b.height);

const intersect = (a: Box, b: Box): Box | null => {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
};

const contains = (outer: Box, inner: Box, tol = CONTAIN_TOLERANCE): boolean =>
  inner.left >= outer.left - tol &&
  inner.top >= outer.top - tol &&
  inner.left + inner.width <= outer.left + outer.width + tol &&
  inner.top + inner.height <= outer.top + outer.height + tol;

const round = (n: number): number => Math.round(n);

const originFactor = (origin: unknown, fallback: number): number => {
  if (origin === 'center') return 0.5;
  if (origin === 'right' || origin === 'bottom') return 1;
  if (origin === 'left' || origin === 'top') return 0;
  return fallback;
};

/** Axis-aligned bounding box of a fabric-like object (or a plain `{left, top, width, height}` record). */
export const objectBox = (o: any): Box | null => {
  if (!o || typeof o !== 'object') return null;
  const scaleX = num(o.scaleX, 1);
  const scaleY = num(o.scaleY, 1);
  let w = num(o.width, 0) * Math.abs(scaleX);
  let h = num(o.height, 0) * Math.abs(scaleY);
  if ((!w || !h) && num(o.radius, 0) > 0) {
    w = num(o.radius, 0) * 2 * Math.abs(scaleX);
    h = num(o.radius, 0) * 2 * Math.abs(scaleY);
  }
  const left = num(o.left, NaN);
  const top = num(o.top, NaN);
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  const ox = originFactor(o.originX, 0);
  const oy = originFactor(o.originY, 0);
  const angle = (num(o.angle, 0) * Math.PI) / 180;
  if (!angle) {
    return { left: left - ox * w, top: top - oy * h, width: w, height: h };
  }
  // Rotate the four corners about the anchor (fabric rotates around the origin point).
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [cx, cy] of [[-ox * w, -oy * h], [(1 - ox) * w, -oy * h], [(1 - ox) * w, (1 - oy) * h], [-ox * w, (1 - oy) * h]]) {
    xs.push(left + cx * cos - cy * sin);
    ys.push(top + cx * sin + cy * cos);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { left: minX, top: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
};

/** Box of a DOM widget: x/y is its centre in world space. */
export const widgetBox = (el: DomElementLike): Box | null => {
  if (!el || typeof el !== 'object') return null;
  const x = num(el.x, NaN);
  const y = num(el.y, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = num(el.width, 0) * Math.abs(num(el.scaleX, 1));
  const h = num(el.height, 0) * Math.abs(num(el.scaleY, 1));
  return { left: x - w / 2, top: y - h / 2, width: w, height: h };
};

const listObjects = (canvasLike: CanvasLike): any[] => {
  if (!canvasLike) return [];
  if (Array.isArray(canvasLike)) return canvasLike;
  try {
    const objs = canvasLike.getObjects();
    return Array.isArray(objs) ? objs : [];
  } catch {
    return [];
  }
};

const normaliseViewport = (vp: ViewportRect): Box => ({
  left: num(vp?.left ?? vp?.x, 0),
  top: num(vp?.top ?? vp?.y, 0),
  width: Math.max(1, num(vp?.width, 1920)),
  height: Math.max(1, num(vp?.height, 1080))
});

const severityRank: Record<BoardIssueSeverity, number> = { high: 0, medium: 1, low: 2 };
const kindRank: Record<BoardIssueKind, number> = { overlap: 0, off_viewport: 1, clipped: 2, too_small: 3, empty_render: 4 };

/**
 * Measures the board. `canvasLike` is a fabric canvas (anything with `getObjects()`) or an array of
 * fabric-like / plain objects; `domElements` is the store's widget map; `viewport` is the visible WORLD rectangle.
 */
export const observeBoard = (
  canvasLike: CanvasLike,
  domElements: Record<string, DomElementLike> | null | undefined,
  viewport: ViewportRect,
  options: ObserveOptions = {}
): BoardObservationResult => {
  const vp = normaliseViewport(viewport);
  const focus = options.focusIds ? new Set(options.focusIds) : null;
  const probes = options.probes || {};
  const items: Item[] = [];
  const connectors: Item[] = [];
  const seenIds = new Set<string>();
  let objectCount = 0;

  listObjects(canvasLike).forEach((o, index) => {
    if (!o || typeof o !== 'object') return;
    if (o.isDomPlaceholder) return; // represented by its widget entry
    if (o.visible === false) return;
    const box = objectBox(o);
    if (!box) return;
    objectCount++;
    let id = typeof o.id === 'string' && o.id ? o.id : `obj#${index}`;
    if (seenIds.has(id)) id = `${id}#${index}`;
    seenIds.add(id);
    if (id.startsWith('__')) return;
    const type = String(o.type || 'object');
    const item: Item = {
      id,
      isWidget: false,
      isText: TEXT_TYPES.has(type),
      type,
      box,
      anchor: { x: num(o.left, box.left), y: num(o.top, box.top) }
    };
    if (CONNECTOR_TYPES.has(type) || CONNECTOR_ID.test(id)) connectors.push(item);
    else items.push(item);
  });

  const widgetEntries: Array<[string, DomElementLike]> = Object.entries(domElements || {}).filter(([, el]) => el && typeof el === 'object');
  let widgetCount = 0;
  for (const [id, el] of widgetEntries) {
    const box = widgetBox(el);
    if (!box) continue;
    widgetCount++;
    items.push({
      id,
      isWidget: true,
      isText: false,
      type: String(el.componentType || 'WIDGET'),
      box,
      anchor: { x: num(el.x, 0), y: num(el.y, 0) }
    });
  }

  const inFocus = (id: string): boolean => !focus || focus.has(id);
  const issues: BoardIssue[] = [];

  // ── overlap (connectors/paths ignored; text fully inside a shape is intentional) ────────────────
  const considered = items.slice(0, MAX_ITEMS);
  for (let i = 0; i < considered.length; i++) {
    for (let j = i + 1; j < considered.length; j++) {
      const a = considered[i];
      const b = considered[j];
      if (!inFocus(a.id) && !inFocus(b.id)) continue;
      const inter = intersect(a.box, b.box);
      if (!inter) continue;
      const interArea = area(inter);
      const minArea = Math.min(area(a.box), area(b.box));
      if (minArea <= 0 || interArea < OVERLAP_MIN_AREA_PX) continue;

      const bothObjects = !a.isWidget && !b.isWidget;
      if (bothObjects) {
        const aInB = contains(b.box, a.box);
        const bInA = contains(a.box, b.box);
        // A label inside a shape (or a shape inside a bigger one) is how people draw; text on text is a real clash.
        if ((aInB || bInA) && !(a.isText && b.isText)) continue;
      }

      const ratio = interArea / minArea;
      const widgetInvolved = a.isWidget || b.isWidget;
      const minRatio = widgetInvolved ? 0.05 : 0.12;
      if (ratio < minRatio) continue;
      const severity: BoardIssueSeverity = widgetInvolved
        ? ratio >= 0.35 ? 'high' : ratio >= 0.1 ? 'medium' : 'low'
        : ratio >= 0.5 ? 'high' : ratio >= 0.2 ? 'medium' : 'low';
      issues.push({
        kind: 'overlap',
        ids: [a.id, b.id],
        detail: `${Math.round(ratio * 100)}% of the smaller item is covered`,
        severity
      });
    }
  }

  // ── viewport / size / render checks per item ────────────────────────────────────────────────────
  for (const item of items) {
    if (!inFocus(item.id)) continue;
    const { box } = item;
    const boxArea = area(box);

    if (boxArea > 0) {
      const visible = intersect(box, vp);
      const visibleRatio = visible ? area(visible) / boxArea : 0;
      if (visibleRatio < 0.01) {
        issues.push({
          kind: 'off_viewport',
          ids: [item.id],
          detail: 'entirely outside the visible area',
          severity: item.isWidget ? 'high' : 'medium'
        });
      } else if (visibleRatio < CLIPPED_VISIBLE_RATIO) {
        const fits = box.width <= vp.width * 1.02 && box.height <= vp.height * 1.02;
        // An item bigger than the screen cannot be fixed by moving it: do not nag about it.
        if (fits) {
          issues.push({
            kind: 'clipped',
            ids: [item.id],
            detail: `${Math.round(visibleRatio * 100)}% visible`,
            severity: visibleRatio < 0.5 ? 'high' : 'medium'
          });
        }
      }
    }

    if (item.isWidget) {
      if (box.width < WIDGET_MIN_W || box.height < WIDGET_MIN_H) {
        issues.push({
          kind: 'too_small',
          ids: [item.id],
          detail: `widget ${round(box.width)}x${round(box.height)}px is too small to use`,
          severity: 'medium'
        });
      }
      const probe = probes[item.id];
      if (probe && probe.mounted) {
        if (probe.hasError) {
          issues.push({ kind: 'empty_render', ids: [item.id], detail: 'widget reported a render error', severity: 'high' });
        } else if (!probe.rendered && CONTENT_WIDGETS.has(item.type)) {
          issues.push({ kind: 'empty_render', ids: [item.id], detail: 'widget rendered no content', severity: 'high' });
        }
      }
    } else if (Math.max(box.width, box.height) < SHAPE_MIN_SIDE) {
      issues.push({
        kind: 'too_small',
        ids: [item.id],
        detail: `${round(box.width)}x${round(box.height)}px is barely visible`,
        severity: 'low'
      });
    }
  }

  issues.sort((x, y) => severityRank[x.severity] - severityRank[y.severity] || kindRank[x.kind] - kindRank[y.kind]);

  const all = [...items, ...connectors];
  let bounds: BoardBounds | null = null;
  for (const it of all) {
    if (area(it.box) <= 0 && it.box.width <= 0 && it.box.height <= 0) continue;
    if (!bounds) {
      bounds = {
        left: it.box.left, top: it.box.top, right: it.box.left + it.box.width, bottom: it.box.top + it.box.height,
        width: 0, height: 0
      };
    } else {
      bounds.left = Math.min(bounds.left, it.box.left);
      bounds.top = Math.min(bounds.top, it.box.top);
      bounds.right = Math.max(bounds.right, it.box.left + it.box.width);
      bounds.bottom = Math.max(bounds.bottom, it.box.top + it.box.height);
    }
  }
  if (bounds) {
    bounds.width = bounds.right - bounds.left;
    bounds.height = bounds.bottom - bounds.top;
    bounds = {
      left: round(bounds.left), top: round(bounds.top), right: round(bounds.right), bottom: round(bounds.bottom),
      width: round(bounds.width), height: round(bounds.height)
    };
  }

  const boxes: Record<string, BoxTuple> = {};
  for (const it of items) {
    boxes[it.id] = [round(it.box.left), round(it.box.top), round(it.box.width), round(it.box.height), round(it.anchor.x), round(it.anchor.y)];
  }

  return {
    issues: issues.slice(0, MAX_ISSUES),
    summary: { objectCount, widgetCount, bounds },
    boxes
  };
};

/**
 * Reads what the DOM already shows about widgets. Safe to call anywhere (returns `{}` without a document).
 * `root` defaults to `document`.
 */
export const collectWidgetProbes = (ids: Iterable<string>, root?: ParentNode | null): Record<string, WidgetProbe> => {
  const scope: ParentNode | null = root ?? (typeof document !== 'undefined' ? document : null);
  const out: Record<string, WidgetProbe> = {};
  if (!scope) return out;
  for (const id of ids) {
    let host: Element | null = null;
    try {
      host = scope.querySelector(`[data-widget-host="${String(id).replace(/["\\]/g, '\\$&')}"]`);
    } catch {
      host = null;
    }
    if (!host) {
      out[id] = { mounted: false, rendered: false, hasError: false };
      continue;
    }
    const text = (host.textContent || '').trim();
    const hasMarker = !!host.querySelector('[data-render-error]') || host.hasAttribute('data-render-error');
    const hasMermaidFailure = /gagal merender diagram/i.test(text);
    const hasMedia = !!host.querySelector('svg, canvas, img, video, iframe, table');
    out[id] = {
      mounted: true,
      hasError: hasMarker || hasMermaidFailure,
      rendered: hasMedia || text.length > 0
    };
  }
  return out;
};

/** Short, stable signature of an issue list (used to detect "the fix changed nothing"). */
export const issueSignature = (issues: BoardIssue[]): string =>
  issues
    .map(i => `${i.kind}:${[...i.ids].sort().join('+')}`)
    .sort()
    .join('|');

export const MAX_OBSERVATION_BYTES = 2000;

const utf8Length = (s: string): number => {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  return s.length;
};

const SEV_CODE: Record<BoardIssueSeverity, string> = { high: 'H', medium: 'M', low: 'L' };

/**
 * Compact JSON text for the `boardObservation` request field (< 2 KB, no images). Lowest-severity issues are
 * dropped first when it would not fit; `more` says how many were left out.
 */
export const buildObservationPayload = (
  result: BoardObservationResult,
  viewport: ViewportRect,
  issuesToSend: BoardIssue[] = result.issues,
  maxBytes: number = MAX_OBSERVATION_BYTES
): string => {
  const vp = normaliseViewport(viewport);
  const build = (list: BoardIssue[], omitted: number): string => {
    const boxes: Record<string, BoxTuple> = {};
    const issues = list.map(i => {
      const ids = i.ids.slice(0, 6);
      for (const id of ids) if (result.boxes[id]) boxes[id] = result.boxes[id];
      return { k: i.kind, ids, d: i.detail.slice(0, 80), s: SEV_CODE[i.severity] };
    });
    return JSON.stringify({
      v: 1,
      vp: [round(vp.left), round(vp.top), round(vp.width), round(vp.height)],
      n: [result.summary.objectCount, result.summary.widgetCount],
      issues,
      boxes,
      ...(omitted > 0 ? { more: omitted } : {})
    });
  };

  let list = [...issuesToSend].sort((x, y) => severityRank[x.severity] - severityRank[y.severity]);
  let payload = build(list, 0);
  let omitted = 0;
  while (utf8Length(payload) > maxBytes && list.length > 1) {
    list = list.slice(0, -1);
    omitted++;
    payload = build(list, omitted);
  }
  return payload;
};
