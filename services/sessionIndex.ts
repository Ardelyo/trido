import { get, keys, update } from 'idb-keyval';
import { BoardSession, PageState, SessionMeta } from '../types';

/**
 * Lightweight session index persisted under its own idb key so the history list never has to
 * deserialize full boards (canvas JSON, base64 images, messages). Kept separate from ./db so the
 * store can use the pure helpers without depending on the full-session CRUD module.
 */
export const SESSION_STORE_PREFIX = 'board_session_';
/** Lightweight list of all sessions (no canvas/messages). */
export const SESSION_INDEX_KEY = 'session_index';
const STORE_PREFIX = SESSION_STORE_PREFIX;

export function metaFromSession(session: BoardSession): SessionMeta {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    thumbnail: session.thumbnail,
    sizeBytes: session.sizeBytes,
    pageCount: Array.isArray(session.pages) ? session.pages.length : (session.pageCount ?? 1),
  };
}

/**
 * Builds a BoardSession-shaped list item from an index record. `pages` is a preview-only stub array
 * (length === pageCount, first page carries the thumbnail) so list UIs that read `pages[0].previewDataUrl`
 * and `pages.length` keep working. It carries NO canvas/dom data and no messages: never export or
 * duplicate these directly — use `getSessionFromDb(id)` for the real data.
 */
export function metaToListItem(meta: SessionMeta): BoardSession {
  const count = Math.max(1, meta.pageCount || 1);
  const pages: PageState[] = Array.from({ length: count }, (_, i) => ({
    canvas: {},
    dom: {},
    previewDataUrl: i === 0 ? meta.thumbnail : '',
    mindmapNodes: [],
  }));
  return {
    id: meta.id,
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    thumbnail: meta.thumbnail,
    sizeBytes: meta.sizeBytes,
    pages,
    pageCount: count,
    isMeta: true,
    metaSourceId: meta.id,
  };
}

export async function readAllFullSessions(): Promise<BoardSession[]> {
  const allKeys = await keys();
  const sessionKeys = allKeys.filter(k => typeof k === 'string' && k.startsWith(STORE_PREFIX));

  const sessions: BoardSession[] = [];
  for (const key of sessionKeys) {
    const session = await get(key);
    if (session) {
      sessions.push(session as BoardSession);
    }
  }
  return sessions;
}

let indexBuild: Promise<SessionMeta[]> | null = null;

/** Returns the session index (newest first). Builds it once from existing full sessions if missing (migration). */
export async function getSessionIndex(): Promise<SessionMeta[]> {
  const existing = await get(SESSION_INDEX_KEY);
  if (Array.isArray(existing)) {
    return [...(existing as SessionMeta[])].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  if (!indexBuild) {
    indexBuild = (async () => {
      const all = await readAllFullSessions();
      const index = all.map(metaFromSession).sort((a, b) => b.updatedAt - a.updatedAt);
      // Another save may have created the index while we were scanning: merge instead of overwrite.
      await update(SESSION_INDEX_KEY, (current: SessionMeta[] | undefined) => {
        if (!Array.isArray(current)) return index;
        const known = new Set(current.map(m => m.id));
        return [...current, ...index.filter(m => !known.has(m.id))];
      });
      return index;
    })().finally(() => { indexBuild = null; });
  }
  return indexBuild;
}

export async function upsertIndexEntry(meta: SessionMeta): Promise<void> {
  // Make sure the index exists first so we never replace a missing index with a 1-entry one.
  await getSessionIndex();
  await update(SESSION_INDEX_KEY, (current: SessionMeta[] | undefined) => {
    const list = Array.isArray(current) ? current.filter(m => m.id !== meta.id) : [];
    list.push(meta);
    return list;
  });
}

export async function removeIndexEntry(id: string): Promise<void> {
  await getSessionIndex();
  await update(SESSION_INDEX_KEY, (current: SessionMeta[] | undefined) =>
    Array.isArray(current) ? current.filter(m => m.id !== id) : []
  );
}

