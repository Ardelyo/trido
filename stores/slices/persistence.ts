import type { StoreApi } from 'zustand';
import { CONFIG } from '../../constants';
import { saveSessionToDb, getSessionFromDb } from '../../services/db';
import { metaFromSession, metaToListItem } from '../../services/sessionIndex';
import { toast } from '../../utils/toast';
import type { BoardSession, ChatMessage, DomElementState, PageState } from '../../types';
import { MAX_STORED_MESSAGES } from './messages';
import type { AppStore } from './types';

// ============================================================================
// SESSION PERSISTENCE MACHINERY (serialized saves, autosave retry, message caps)
// Bound to the store instance by store.ts (bindPersistenceStore) so this module never imports it.
// ============================================================================
let boundApi: StoreApi<AppStore> | null = null;
export const bindPersistenceStore = (api: StoreApi<AppStore>): void => {
  boundApi = api;
};
const store = (): StoreApi<AppStore> => {
  if (!boundApi) throw new Error('persistence store not bound');
  return boundApi;
};

let autoSaveTimeout: ReturnType<typeof setTimeout> | undefined;
let autoSaveFailures = 0;
let saveChain: Promise<void> = Promise.resolve();
/** True while saveCurrentSession is asking the canvas to snapshot itself (must not re-arm autosave). */
let snapshotInProgress = false;
let loadToken = 0;

export const clearPendingAutoSave = () => {
  if (autoSaveTimeout !== undefined) {
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = undefined;
  }
};

const describeError = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err);

const handleAutoSaveFailure = (err: unknown) => {
  autoSaveFailures += 1;
  const quota = err instanceof Error && /quota/i.test(`${err.name} ${err.message}`);
  const msg = quota ? 'Penyimpanan peramban penuh' : 'Gagal menyimpan otomatis';
  console.error('[autosave] save failed:', describeError(err));
  store().setState({ lastSaveError: msg });
  if (autoSaveFailures === 1) {
    toast.error(`${msg}. Trido akan mencoba lagi; unduh cadangan (.trido) agar karya aman.`);
  }
  // Keep retry state: back off 5s, 10s, 20s, 40s, 60s and then wait for the next edit to re-arm.
  if (autoSaveFailures <= 5 && store().getState().currentSessionId) {
    scheduleAutoSave(Math.min(60000, 5000 * Math.pow(2, autoSaveFailures - 1)));
  }
};

export function scheduleAutoSave(delayMs: number = CONFIG.ui.autoSaveDebounceMs) {
  clearPendingAutoSave();
  autoSaveTimeout = setTimeout(() => {
    autoSaveTimeout = undefined;
    if (!store().getState().currentSessionId) return;
    store().getState().saveCurrentSession().catch(handleAutoSaveFailure);
  }, delayMs);
}

/** Persist unsaved edits of the board we are about to leave (synchronous snapshot, async write). */
export const flushPendingAutoSave = () => {
  if (autoSaveTimeout === undefined) return;
  clearPendingAutoSave();
  if (store().getState().currentSessionId) {
    store().getState().saveCurrentSession().catch(handleAutoSaveFailure);
  }
};

const isBlankBoard = (pages: PageState[], currentPageIndex: number, domElements: Record<string, DomElementState>, messages: ChatMessage[]): boolean => {
  if (messages.some(m => m.role === 'user')) return false;
  return pages.every((page, i) => {
    const objs = (page.canvas as any)?.objects;
    const hasObjects = Array.isArray(objs) && objs.length > 0;
    const dom = i === currentPageIndex ? domElements : page.dom;
    return !hasObjects && Object.keys(dom || {}).length === 0;
  });
};

export interface SaveJob {
  session: BoardSession;
  needsStoredMeta: boolean;
}

/**
 * Synchronous half of a save: snapshot the canvas and capture exactly what will be written, so edits made
 * (or a board switch) while the DB write is queued/in flight can never leak into this record.
 */
export function prepareSave(title: string | undefined, skipSnapshot: boolean): SaveJob | null {
  if (!skipSnapshot && typeof window !== 'undefined' && typeof (window as any).__snapshotCanvas === 'function') {
    snapshotInProgress = true;
    try {
      (window as any).__snapshotCanvas();
    } catch (err) {
      console.warn('Canvas snapshot before save failed:', describeError(err));
    } finally {
      snapshotInProgress = false;
    }
  }

  const state = store().getState();
  const startedWith = state.currentSessionId;
  const { pages, messages, lessonPlan, sessions, currentPageIndex, domElements } = state;

  // Never persist an empty board as a brand-new "Papan Tanpa Judul" (stray autosave / double click).
  if (startedWith === null && title === undefined && isBlankBoard(pages, currentPageIndex, domElements, messages)) {
    return null;
  }

  const now = Date.now();
  const id = startedWith || `${now}${Math.floor(Math.random() * 1000)}`.slice(0, 16);
  const existing = startedWith ? sessions.find(s => s.id === startedWith) : undefined;

  // The new id becomes current immediately (synchronously), so a second save or a board switch can never
  // observe "no session" and create a duplicate / overwrite another record (B3).
  if (startedWith === null) store().setState({ currentSessionId: id });

  const session: BoardSession = {
    id,
    title: title || existing?.title || 'Papan Tanpa Judul',
    updatedAt: now,
    createdAt: existing?.createdAt || now,
    thumbnail: pages[0]?.previewDataUrl || 'https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?w=500&q=80',
    sizeBytes: estimateSessionSize(pages),
    pages,
    messages: messages.slice(-MAX_STORED_MESSAGES),
    lessonPlan,
  };
  return { session, needsStoredMeta: Boolean(startedWith && !existing && !title) };
}

async function commitSave(job: SaveJob): Promise<void> {
  const session = { ...job.session };
  if (job.needsStoredMeta) {
    // The list was not loaded yet: keep the stored title/createdAt rather than resetting them.
    const stored = await getSessionFromDb(session.id);
    if (stored) {
      session.title = stored.title || session.title;
      session.createdAt = stored.createdAt || session.createdAt;
    }
  }
  await saveSessionToDb(session);
  autoSaveFailures = 0;
  // Update only this entry in the list instead of re-reading every session.
  const item = metaToListItem(metaFromSession(session));
  store().setState(state => ({
    lastSaveError: null,
    sessions: [item, ...state.sessions.filter(s => s.id !== item.id)].sort((a, b) => b.updatedAt - a.updatedAt),
  }));
}
// ============================================================================
// ZERO-COST SIZE ESTIMATOR (Replaces JSON.stringify)
// ============================================================================
const estimateSessionSize = (pages: BoardSession['pages']): number => {
  let bytes = 0;
  
  for (const page of pages) {
    // Canvas objects estimation
    const canvasObj = page.canvas as any;
    if (canvasObj && canvasObj.objects) {
      bytes += canvasObj.objects.length * 180; // avg 180 bytes/object
    }
    
    // DOM elements estimation
    if (page.dom) {
      bytes += Object.keys(page.dom).length * 420;
    }
    
    // Preview image (base64 overhead ~33%)
    if (page.previewDataUrl) {
      bytes += page.previewDataUrl.length * 0.75;
    }
    
    // Viewport transform (negligible)
    bytes += 48;
  }
  
  return Math.max(bytes, 512); // Minimum 512 bytes
};

/** Serializes DB writes so two saves can never interleave. Returns the write's promise. */
export const enqueueSave = (job: SaveJob): Promise<void> => {
  const run = saveChain.then(() => commitSave(job));
  saveChain = run.catch(() => undefined);
  return run;
};

/** Resolves once any in-flight save finished (errors swallowed). */
export const settleSaveChain = (): Promise<void> => saveChain.catch(() => undefined);

export const bumpLoadToken = (): number => ++loadToken;
export const isCurrentLoadToken = (token: number): boolean => token === loadToken;
export const isSnapshotInProgress = (): boolean => snapshotInProgress;
