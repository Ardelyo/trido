import * as Y from 'yjs';

/**
 * Yjs scene model for CRDT board sync. Browser + Node, no DOM dependencies, JSON-only values.
 *
 *   objects: Y.Map<string, any>   fabric object JSON keyed by `id` (last-writer-wins per object)
 *   widgets: Y.Map<string, any>   widget (DomElementState-shaped) JSON keyed by widget id
 *   meta:    Y.Map<any>           pageIndex, lastViewport, background, schemaVersion, order
 *
 * `meta.order` is the z-order (array of object keys). It is LWW as a whole; keys missing from it are appended in
 * sorted key order so every replica derives the identical array from identical doc contents.
 */

export const YJS_SCHEMA_VERSION = 1;

/** Local structural copy of the widget shape (deliberately not imported from types.ts). */
export interface YWidget {
  id: string;
  html?: string;
  componentType?: string;
  config?: unknown;
  x?: number; y?: number; width?: number; height?: number;
  scaleX?: number; scaleY?: number; rotation?: number; zIndex?: number;
  [k: string]: unknown;
}

export interface YSceneMeta {
  pageIndex?: number;
  lastViewport?: number[] | null;
  background?: string | null;
  schemaVersion?: number;
}

export interface YScene {
  objects: any[];
  widgets: Record<string, any>;
  meta?: YSceneMeta;
}

export interface KeyChanges { added: string[]; updated: string[]; removed: string[] }
export interface SceneChange {
  objects: KeyChanges & { reordered: boolean };
  widgets: KeyChanges;
  meta: string[];
}

const ORDER_KEY = 'order';
const META_KEYS: (keyof YSceneMeta)[] = ['pageIndex', 'lastViewport', 'background', 'schemaVersion'];

export const getObjects = (doc: Y.Doc) => doc.getMap<any>('objects');
export const getWidgets = (doc: Y.Doc) => doc.getMap<any>('widgets');
export const getMeta = (doc: Y.Doc) => doc.getMap<any>('meta');

// ── helpers ──────────────────────────────────────────────────────────────────

/** JSON-only deep clone (drops undefined/functions, NaN -> null) so docs only ever hold plain JSON. */
export const toPlain = <T>(v: T): T => {
  if (v === undefined) return v;
  if (v instanceof Y.AbstractType) return JSON.parse(JSON.stringify(v.toJSON()));
  return JSON.parse(JSON.stringify(v));
};

export const deepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], bb[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  if (ak.length !== Object.keys(bo).length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(bo, k) || !deepEqual(ao[k], bo[k])) return false;
  }
  return true;
};

const fnv = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
};

/** Binary payloads arrive as Uint8Array, Buffer, ArrayBuffer or number[] depending on transport. */
export const toUint8 = (v: unknown, maxLen = Infinity): Uint8Array | null => {
  let out: Uint8Array | null = null;
  if (v instanceof Uint8Array) out = v;
  else if (v instanceof ArrayBuffer) out = new Uint8Array(v);
  else if (ArrayBuffer.isView(v)) out = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  else if (Array.isArray(v) && v.length <= maxLen && v.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) out = Uint8Array.from(v as number[]);
  if (!out || out.length > maxLen) return null;
  return out;
};

/** Stable key of each scene object: its `id`, else a content hash (duplicates get `#n`). */
export const objectKeys = (objects: readonly any[]): string[] => {
  const seen = new Map<string, number>();
  return objects.map(o => {
    let base: string;
    if (o && (typeof o.id === 'string' || typeof o.id === 'number') && String(o.id) !== '') base = String(o.id);
    else base = `~${fnv(JSON.stringify(o ?? null))}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
};

const setIfChanged = (map: Y.Map<any>, key: string, value: unknown): boolean => {
  const next = toPlain(value);
  if (map.has(key) && deepEqual(toPlain(map.get(key)), next)) return false;
  map.set(key, next);
  return true;
};

// ── scene <-> doc ────────────────────────────────────────────────────────────

export const sceneFromDoc = (doc: Y.Doc): YScene => {
  const objMap = getObjects(doc);
  const order = getMeta(doc).get(ORDER_KEY);
  const objects: any[] = [];
  const used = new Set<string>();
  if (Array.isArray(order)) {
    for (const k of order) {
      if (typeof k === 'string' && objMap.has(k) && !used.has(k)) { used.add(k); objects.push(toPlain(objMap.get(k))); }
    }
  }
  const rest = Array.from(objMap.keys()).filter(k => !used.has(k)).sort();
  for (const k of rest) objects.push(toPlain(objMap.get(k)));

  const widgets: Record<string, any> = {};
  for (const k of Array.from(getWidgets(doc).keys()).sort()) widgets[k] = toPlain(getWidgets(doc).get(k));

  const meta: YSceneMeta = {};
  const m = getMeta(doc);
  for (const k of META_KEYS) if (m.has(k)) (meta as any)[k] = toPlain(m.get(k));
  return { objects, widgets, meta };
};

/**
 * Diffs `scene` against the doc and applies only the differences in ONE transaction.
 * Returns true if anything changed (an unchanged scene produces no transaction update at all).
 */
export const applySceneToDoc = (doc: Y.Doc, scene: YScene, origin: unknown = 'local'): boolean => {
  let changed = false;
  doc.transact(() => {
    const objMap = getObjects(doc);
    const keys = objectKeys(scene.objects ?? []);
    const wanted = new Set(keys);
    (scene.objects ?? []).forEach((o, i) => { if (setIfChanged(objMap, keys[i], o)) changed = true; });
    for (const k of Array.from(objMap.keys())) if (!wanted.has(k)) { objMap.delete(k); changed = true; }

    const meta = getMeta(doc);
    // Order: compare against the order as currently resolved from the doc so concurrent additions don't churn it.
    const currentKeys = sceneKeysInOrder(doc, objMap, meta);
    if (!deepEqual(currentKeys, keys)) { meta.set(ORDER_KEY, keys); changed = true; }

    const widgetMap = getWidgets(doc);
    const w = scene.widgets ?? {};
    for (const [id, el] of Object.entries(w)) if (setIfChanged(widgetMap, id, el)) changed = true;
    for (const k of Array.from(widgetMap.keys())) if (!Object.prototype.hasOwnProperty.call(w, k)) { widgetMap.delete(k); changed = true; }

    const sm = scene.meta ?? {};
    for (const k of META_KEYS) {
      if ((sm as any)[k] !== undefined && setIfChanged(meta, k, (sm as any)[k])) changed = true;
    }
    if (!meta.has('schemaVersion') && setIfChanged(meta, 'schemaVersion', YJS_SCHEMA_VERSION)) changed = true;
  }, origin);
  return changed;
};

const sceneKeysInOrder = (doc: Y.Doc, objMap: Y.Map<any>, meta: Y.Map<any>): string[] => {
  void doc;
  const order = meta.get(ORDER_KEY);
  const used = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(order)) for (const k of order) if (typeof k === 'string' && objMap.has(k) && !used.has(k)) { used.add(k); out.push(k); }
  for (const k of Array.from(objMap.keys()).filter(k2 => !used.has(k2)).sort()) out.push(k);
  return out;
};

export const docFromScene = (scene: YScene, origin: unknown = 'init'): Y.Doc => {
  const doc = new Y.Doc();
  applySceneToDoc(doc, scene, origin);
  return doc;
};

/**
 * Reports changes batched per transaction. Transactions whose origin === `localOrigin` are ignored (no echo).
 * Returns an unsubscribe function.
 */
export const observeScene = (
  doc: Y.Doc,
  cb: (change: SceneChange, tr: Y.Transaction) => void,
  localOrigin?: unknown
): (() => void) => {
  const objMap = getObjects(doc);
  const widgetMap = getWidgets(doc);
  const meta = getMeta(doc);
  let pending: SceneChange | null = null;
  const fresh = (): SceneChange => ({
    objects: { added: [], updated: [], removed: [], reordered: false },
    widgets: { added: [], updated: [], removed: [] },
    meta: []
  });
  const collect = (target: KeyChanges, e: Y.YMapEvent<any>) => {
    for (const [k, c] of e.keys) {
      if (c.action === 'add') target.added.push(k);
      else if (c.action === 'update') target.updated.push(k);
      else target.removed.push(k);
    }
  };
  const skip = (e: Y.YMapEvent<any>) => localOrigin !== undefined && e.transaction.origin === localOrigin;
  const onObjects = (e: Y.YMapEvent<any>) => { if (!skip(e)) collect((pending ??= fresh()).objects, e); };
  const onWidgets = (e: Y.YMapEvent<any>) => { if (!skip(e)) collect((pending ??= fresh()).widgets, e); };
  const onMeta = (e: Y.YMapEvent<any>) => {
    if (skip(e)) return;
    const p = (pending ??= fresh());
    for (const k of e.keys.keys()) { if (k === ORDER_KEY) p.objects.reordered = true; else p.meta.push(k); }
  };
  const onAfter = (tr: Y.Transaction) => {
    if (!pending) return;
    const out = pending;
    pending = null;
    cb(out, tr);
  };
  objMap.observe(onObjects);
  widgetMap.observe(onWidgets);
  meta.observe(onMeta);
  doc.on('afterTransaction', onAfter);
  return () => {
    objMap.unobserve(onObjects);
    widgetMap.unobserve(onWidgets);
    meta.unobserve(onMeta);
    doc.off('afterTransaction', onAfter);
  };
};

/** Canonical comparison of two scenes (used by tests / convergence checks). */
export const sceneEquals = (a: YScene, b: YScene): boolean => deepEqual(toPlain(a), toPlain(b));

export const EMPTY_UPDATE_MAX_BYTES = 2;
