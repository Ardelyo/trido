import type { StateCreator } from 'zustand';
import type { AppStore, SessionSlice } from './types';
import type { DomElementState, PageState, MindmapNodeRecord } from '../../types';
import { getSessionIndex, metaToListItem } from '../../services/sessionIndex';
import { getSessionFromDb, deleteSessionFromDb } from '../../services/db';
import { migrateLegacyPage, migrateLegacyPages } from '../../utils/scene/migrate';
import { bumpLoadToken, clearPendingAutoSave, enqueueSave, flushPendingAutoSave, isCurrentLoadToken, prepareSave, settleSaveChain } from './persistence';
import { prepareMessages } from './messages';

export const createSessionSlice: StateCreator<AppStore, [], [], SessionSlice> = (set, get) => ({
  currentSessionId: null,
  sessionLoadTimestamp: 0,
  sessions: [],
  boardGeneration: 0,
  lastSaveError: null,
  
  loadSessions: async () => {
    const index = await getSessionIndex();
    set({ sessions: index.map(metaToListItem) });
  },
  
  saveCurrentSession: (title) => {
    const job = prepareSave(title, false);
    if (!job) return Promise.resolve();
    // Writes are serialized by the persistence queue so two saves can never interleave.
    return enqueueSave(job);
  },
  
  createNewSession: () => {
    flushPendingAutoSave();
    bumpLoadToken();
    set((state) => ({
      currentSessionId: null,
      sessionLoadTimestamp: Date.now(),
      pages: [{ canvas: {}, dom: {}, previewDataUrl: '', mindmapNodes: [] }],
      currentPageIndex: 0,
      domElements: {},
      messages: prepareMessages([{ role: 'model', text: 'Halo! Papan tulis baru telah disiapkan.' }]),
      lessonPlan: null,
      activeMindmapNodes: [],
      aiTransaction: null,
      boardGeneration: state.boardGeneration + 1,
    }));
  },
  
  loadSessionData: async (id) => {
    flushPendingAutoSave();
    const token = bumpLoadToken();
    const session = await getSessionFromDb(id);
    if (!isCurrentLoadToken(token)) return; // user opened/created another board meanwhile
    if (session && Array.isArray(session.pages) && session.pages.length > 0) {
      clearPendingAutoSave();
      const pages = migrateLegacyPages(session.pages);
      const initialPage = pages[0];
      set((state) => ({
        currentSessionId: session.id,
        sessionLoadTimestamp: Date.now(),
        pages,
        currentPageIndex: 0,
        domElements: initialPage?.dom || {},
        isHistoryOpen: false,
        lessonPlan: session.lessonPlan || null,
        activeMindmapNodes: initialPage?.mindmapNodes || [],
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1,
        messages: session.messages && session.messages.length > 0 
          ? prepareMessages(session.messages)
          : prepareMessages([{ role: 'model', text: `Memuat sesi "${session.title}". Ada yang bisa saya bantu?` }])
      }));
    }
  },
  
  deleteSession: async (id) => {
    if (get().currentSessionId === id) {
      // Otherwise a pending autosave would immediately resurrect the deleted board.
      clearPendingAutoSave();
    }
    // Let any in-flight save finish first so it cannot re-create the record after deletion.
    await settleSaveChain();
    await deleteSessionFromDb(id);
    set((state) => ({ sessions: state.sessions.filter(s => s.id !== id) }));
    if (get().currentSessionId === id) {
      get().createNewSession();
    }
  },

  importProjectSession: async (data: any) => {
    try {
      let pages: PageState[] = [];
      let initialDom: Record<string, DomElementState> = {};
      let initialMindmap: MindmapNodeRecord[] = [];

      if (data.pages && Array.isArray(data.pages) && data.pages.length > 0) {
        pages = data.pages.map((p: any) => migrateLegacyPage({
          canvas: p.canvas || {},
          dom: p.dom || {},
          previewDataUrl: p.previewDataUrl || '',
          mindmapNodes: p.mindmapNodes || []
        }));
        initialDom = pages[0].dom || {};
        initialMindmap = pages[0].mindmapNodes || [];
      } else if (data.canvas) {
        initialDom = data.dom || {};
        initialMindmap = data.mindmapNodes || [];
        pages = [migrateLegacyPage({
          canvas: data.canvas,
          dom: initialDom,
          previewDataUrl: data.previewDataUrl || '',
          mindmapNodes: initialMindmap
        })];
      } else if (data.objects || data.version) {
        pages = [migrateLegacyPage({
          canvas: data,
          dom: {},
          previewDataUrl: '',
          mindmapNodes: []
        })];
      } else {
        throw new Error('Format file proyek tidak dikenali.');
      }

      flushPendingAutoSave();
      bumpLoadToken();
      const newId = `imported_${Date.now()}`;
      set((state) => ({
        currentSessionId: newId,
        sessionLoadTimestamp: Date.now(),
        pages,
        currentPageIndex: 0,
        domElements: initialDom,
        activeMindmapNodes: initialMindmap,
        isHistoryOpen: false,
        lessonPlan: data.lessonPlan || null,
        aiTransaction: null,
        boardGeneration: state.boardGeneration + 1,
        messages: Array.isArray(data.messages) && data.messages.length > 0
          ? prepareMessages(data.messages)
          : prepareMessages([{ role: 'model', text: 'Sesi papan berhasil diimpor.' }])
      }));

      const title = data.title || `Papan Impor ${new Date().toLocaleDateString('id-ID')}`;
      // The visible canvas still shows the previous board until React re-renders; snapshotting it now would
      // overwrite the imported first page, so persist the imported pages as-is.
      const job = prepareSave(title, true);
      if (job) {
        await enqueueSave(job);
      }
      return true;
    } catch (err) {
      console.error('Failed to import project', err);
      throw err;
    }
  },
});
