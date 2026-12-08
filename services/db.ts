import { get, set, del } from 'idb-keyval';
import { BoardSession } from '../types';
import {
  SESSION_STORE_PREFIX as STORE_PREFIX,
  SESSION_INDEX_KEY,
  metaFromSession,
  metaToListItem,
  getSessionIndex,
  upsertIndexEntry,
  removeIndexEntry,
  readAllFullSessions,
} from './sessionIndex';

// Re-exported for convenience (the store imports these from ./services/sessionIndex directly).
export { SESSION_INDEX_KEY, metaFromSession, metaToListItem, getSessionIndex };

// ── Full session CRUD ───────────────────────────────────────────────────────

export async function saveSessionToDb(session: BoardSession): Promise<void> {
  let toStore = session;

  // List items (from the index) carry no real page data. Writing them verbatim would wipe the board,
  // so merge their metadata (rename / duplicate) onto the stored full session instead.
  if (session.isMeta) {
    const base = (await get(STORE_PREFIX + (session.metaSourceId || session.id))) as BoardSession | undefined;
    if (!base) throw new Error('Sesi sumber tidak ditemukan; tidak dapat menyimpan perubahan.');
    toStore = {
      ...base,
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }

  const clean: BoardSession = { ...toStore };
  delete clean.isMeta;
  delete clean.metaSourceId;
  delete clean.pageCount;

  await set(STORE_PREFIX + clean.id, clean);
  await upsertIndexEntry(metaFromSession(clean));
}

export async function getSessionFromDb(id: string): Promise<BoardSession | undefined> {
  const key = STORE_PREFIX + id;
  return await get(key);
}

export async function deleteSessionFromDb(id: string): Promise<void> {
  const key = STORE_PREFIX + id;
  await del(key);
  await removeIndexEntry(id);
}

/** Loads every FULL session. Heavy — avoid in UI paths; use `getSessionIndex()` for lists. */
export async function getAllSessionsFromDb(): Promise<BoardSession[]> {
  const sessions = await readAllFullSessions();
  // Sort descending by updatedAt
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}
