import type { DomElementState } from '../../types';
import type { FabricCanvasJson, WidgetMap } from './types';
import { isPlaceholderJson } from './types';

/**
 * Legacy persistence (before the scene model) stored a fabric rect with `isDomPlaceholder: true` inside
 * `pages[i].canvas.objects` for every widget, alongside `pages[i].dom`. The store is now the single source of
 * truth: placeholders are stripped on load and re-derived by the reconciler. Orphan placeholders (no widget in
 * `dom`) are simply dropped; widgets without a placeholder need nothing (the reconciler creates it).
 */

export interface PageLike {
  canvas?: any;
  dom?: Record<string, DomElementState> | null;
  [key: string]: any;
}

/** True if `json` is a fabric canvas JSON (or bare object array) that still contains placeholder rects. */
export const hasLegacyPlaceholders = (json: unknown): boolean => {
  const objs = Array.isArray(json) ? json : (json as any)?.objects;
  return Array.isArray(objs) && objs.some(isPlaceholderJson);
};

/** Ids of legacy placeholders in a canvas JSON (diagnostics / tests). */
export const legacyPlaceholderIds = (json: unknown): string[] => {
  const objs = Array.isArray(json) ? json : (json as any)?.objects;
  return Array.isArray(objs) ? objs.filter(isPlaceholderJson).map((o: any) => o.id) : [];
};

/** Strip placeholders from a canvas JSON. Accepts `{objects}` or a bare array (the relay server keeps an array). Never mutates. */
export const stripPlaceholders = (json: any): any => {
  if (Array.isArray(json)) return json.filter((o) => !isPlaceholderJson(o));
  if (json && typeof json === 'object' && Array.isArray(json.objects) && json.objects.some(isPlaceholderJson)) {
    return { ...json, objects: json.objects.filter((o: unknown) => !isPlaceholderJson(o)) };
  }
  return json;
};

/** Returns a page whose canvas has no placeholders and whose `dom` is always an object. Idempotent, non-mutating. */
export const migrateLegacyPage = <P extends PageLike>(page: P): P => {
  const canvas = stripPlaceholders(page?.canvas ?? {});
  const dom: WidgetMap = page?.dom && typeof page.dom === 'object' ? page.dom : {};
  if (canvas === page?.canvas && dom === page?.dom) return page;
  return { ...page, canvas, dom };
};

export const migrateLegacyPages = <P extends PageLike>(pages: P[]): P[] => pages.map(migrateLegacyPage);

/** Convenience for `.trido` / session payloads: `{ pages: [...] }`. */
export const migrateLegacySession = <S extends { pages?: PageLike[] }>(session: S): S =>
  Array.isArray(session?.pages) ? { ...session, pages: migrateLegacyPages(session.pages) } : session;

export type { FabricCanvasJson };
