import type { DomElementState } from '../types';
import { createYjsBoardSync, type YjsBoardSync } from '../services/yjsSync';
import type { SceneChange, YScene } from '../services/yjsScene';
import { applyRemoteCanvas, getScene, isSilenced, serializeCanvas } from '../utils/scene';

/**
 * Binding between the opt-in Yjs transport (`services/yjsSync.ts`) and the live board (fabric canvas + store widgets).
 * Framework-free and dependency-injected so it can be unit tested with a fake canvas; `useSocketSync` wires it to the
 * real socket / store when the server announces `crdt: true` in `room-role`.
 *
 * Host: every local change (fabric events, store widgets / viewport / page index) calls `notifyLocalChange()`, which
 * builds the scene from the CURRENT local state (microtask-batched, so it always lands before any later remote
 * message is processed) and diffs it into the doc. Remote scenes are applied through `applyRemoteCanvas` (guarded, so
 * fabric events never echo) and `setWidgets`. Viewer: receive-only.
 */

export interface YjsBoardStoreAdapter {
  getWidgets(): Record<string, DomElementState>;
  setWidgets(widgets: Record<string, DomElementState>): void;
  getPageIndex(): number;
  getViewport(): number[] | null;
  /** Viewer only: remote viewport (also applied to the canvas). */
  setViewport(viewport: number[]): void;
}

export interface YjsBoardBindingOptions {
  roomId: string;
  role: 'host' | 'viewer';
  send: (event: 'y-sync' | 'y-update', payload: Record<string, unknown>) => void;
  getCanvas: () => any | null;
  store: YjsBoardStoreAdapter;
  /** Test hook: forwarded to createYjsBoardSync. */
  syncOptions?: Partial<Parameters<typeof createYjsBoardSync>[0]>;
  retryMs?: number;
  failsafeMs?: number;
}

export interface YjsBoardBinding {
  readonly role: 'host' | 'viewer';
  readonly sync: YjsBoardSync;
  /** (Re)join: sends the state vector. Call on every `room-role` that carries `crdt: true` (also after reconnects). */
  start(): void;
  handle(event: string, payload: unknown): void;
  handleDisconnect(): void;
  /** Host: something local changed; push the current scene soon. No-op for viewers. */
  notifyLocalChange(): void;
  dispose(): void;
}

const TRANSIENT_IDS = new Set(['agent_cursor', 'spatial_indicator']);
const shallowEqualWidgets = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every(k => a[k] === b[k]);
};

export function createYjsBoardBinding(opts: YjsBoardBindingOptions): YjsBoardBinding {
  const { roomId, role, getCanvas, store } = opts;
  const isHost = role === 'host';
  const retryMs = opts.retryMs ?? 50;
  const failsafeMs = opts.failsafeMs ?? 5000;

  const sync = createYjsBoardSync({ roomId, role, send: opts.send, ...(opts.syncOptions ?? {}) });

  let disposed = false;
  let queued = false;
  let applying = false;
  let applyToken = 0;
  let failsafe: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let remoteRetry: ReturnType<typeof setTimeout> | null = null;
  let retries = 0;
  let initialSynced = false;
  let queuedRemote: { scene: YScene; change: SceneChange | null } | null = null;

  const buildLocalScene = (canvas: any): YScene => {
    const objects = serializeCanvas(canvas).objects.filter(o => o && !o.isDomPlaceholder && !TRANSIENT_IDS.has(String(o.id)));
    return {
      objects,
      widgets: store.getWidgets() as Record<string, any>,
      meta: { pageIndex: store.getPageIndex(), lastViewport: store.getViewport() }
    };
  };

  const pushLocal = () => {
    if (disposed || !isHost) return;
    const canvas = getCanvas();
    if (!canvas) return;
    try { sync.pushScene(buildLocalScene(canvas)); } catch { /* a broken object must not kill the editor */ }
  };

  const run = () => {
    queued = false;
    if (disposed || !isHost || applying) return;
    const canvas = getCanvas();
    if (!canvas) return;
    // Programmatic loads (undo, page switch) are silenced: wait until the board is whole again, then push once.
    const loading = isSilenced(canvas) || getScene(canvas)?.isLoading();
    if (loading) {
      if (retryTimer === null && retries++ < 400) retryTimer = setTimeout(() => { retryTimer = null; notifyLocalChange(); }, retryMs);
      return;
    }
    retries = 0;
    if (!initialSynced) return; // the first sync decides whether local state or the server's doc wins
    pushLocal();
  };

  function notifyLocalChange() {
    if (disposed || !isHost || queued) return;
    queued = true;
    queueMicrotask(run);
  }

  const endApply = (token: number) => {
    if (token !== applyToken) return;
    applying = false;
    if (failsafe) { clearTimeout(failsafe); failsafe = null; }
  };

  const applyRemote = (scene: YScene, change: SceneChange | null) => {
    if (disposed) return;
    const canvas = getCanvas();
    if (!canvas) {
      queuedRemote = { scene, change: null }; // latest whole scene wins
      if (remoteRetry === null) remoteRetry = setTimeout(() => { remoteRetry = null; const q = queuedRemote; queuedRemote = null; if (q) applyRemote(q.scene, q.change); }, 100);
      return;
    }
    const token = ++applyToken;
    applying = true;
    if (failsafe) clearTimeout(failsafe);
    failsafe = setTimeout(() => endApply(token), failsafeMs);
    try {
      const widgetsChanged = !change || change.widgets.added.length + change.widgets.updated.length + change.widgets.removed.length > 0;
      const objectsChanged = !change || change.objects.added.length + change.objects.updated.length + change.objects.removed.length > 0 || change.objects.reordered;
      if (widgetsChanged && !shallowEqualWidgets(scene.widgets, store.getWidgets())) store.setWidgets(scene.widgets as Record<string, DomElementState>);
      const vp = scene.meta?.lastViewport;
      if (!isHost && Array.isArray(vp) && vp.length === 6 && (!change || change.meta.includes('lastViewport'))) {
        store.setViewport(vp);
        try { canvas.setViewportTransform?.(vp); } catch { /* ignore */ }
      }
      if (objectsChanged) {
        applyRemoteCanvas(canvas, { version: '5.3.0', objects: JSON.parse(JSON.stringify(scene.objects)) }, () => endApply(token));
      } else {
        endApply(token);
      }
    } catch {
      endApply(token);
    }
  };

  sync.onRemoteScene((scene, change) => applyRemote(scene, change));

  const onSynced = () => {
    if (initialSynced) return;
    initialSynced = true;
    if (!isHost) return;
    const s = sync.getScene();
    // Fresh room doc: this host's board seeds it. Otherwise the server's content was already applied (remote wins).
    if (s.objects.length === 0 && Object.keys(s.widgets).length === 0) seedWhenCanvasReady();
  };
  const seedWhenCanvasReady = () => {
    if (disposed) return;
    if (getCanvas()) pushLocal();
    else setTimeout(seedWhenCanvasReady, 100);
  };

  return {
    role,
    sync,
    start: () => sync.start(),
    handle(event, payload) {
      sync.handle(event, payload);
      if (event === 'y-sync-reply' && sync.isSynced) onSynced();
    },
    handleDisconnect: () => sync.handleDisconnect(),
    notifyLocalChange,
    dispose() {
      disposed = true;
      for (const t of [failsafe, retryTimer, remoteRetry]) if (t) clearTimeout(t);
      failsafe = retryTimer = remoteRetry = null;
      sync.stop();
    }
  };
}
