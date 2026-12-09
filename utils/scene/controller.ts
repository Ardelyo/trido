import type { DomElementState } from '../../types';
import { beginSilent, isSilenced, withoutEvents } from './guard';
import { SceneHistory } from './history';
import { reconcilePlaceholders, ReconcileOptions } from './reconcile';
import { captureScene, sceneToCanvasJson, serializeCanvas } from './serialize';
import { CanvasLike, FabricCanvasJson, Scene, WidgetMap, cloneJson } from './types';

export interface SceneControllerDeps {
  canvas: CanvasLike;
  getWidgets(): WidgetMap;
  setWidgets(widgets: WidgetMap): void;
  /** Called after every history commit (also when deduped) so the store can persist `pages[i]`. */
  onCommit?(state: { canvasJson: FabricCanvasJson; widgets: WidgetMap }): void;
  /** False while the canvas does not hold the board the store currently points at (page switch pending). */
  isBoardCurrent?(): boolean;
  getReconcileOptions?(): ReconcileOptions;
  historyLimit?: number;
  /** A load whose callback never fires is released after this long. Default 10 s. */
  failsafeMs?: number;
}

export interface SceneController {
  readonly canvas: CanvasLike;
  readonly history: SceneHistory;
  isLoading(): boolean;
  reconcile(): void;
  capture(): Scene;
  commit(): boolean;
  scheduleCommit(): void;
  undo(): boolean;
  redo(): boolean;
  /** Replace objects AND widgets atomically (guarded): loadFromJSON, then setWidgets, then reconcile. */
  applyScene(scene: Scene, done?: () => void): void;
  /** Load a persisted/remote canvas JSON; `widgets` undefined keeps the store's widgets. */
  loadCanvasJson(json: FabricCanvasJson, widgets: WidgetMap | undefined, done?: () => void): void;
  /** Explicit "clear board": drops drawing and widgets, one undoable entry. */
  clearAll(): void;
  resetHistory(seed?: boolean): void;
  dispose(): void;
}

export function createSceneController(deps: SceneControllerDeps): SceneController {
  const { canvas } = deps;
  const history = new SceneHistory(deps.historyLimit ?? 50);
  let loading = 0;
  let inFlight = false;
  let pending: { json: FabricCanvasJson; widgets: WidgetMap | undefined; done?: () => void } | null = null;
  let commitQueued = false;
  let disposed = false;

  const current = () => (deps.isBoardCurrent ? deps.isBoardCurrent() : true);

  const reconcile = () => {
    if (disposed || loading > 0) return;
    reconcilePlaceholders(canvas, deps.getWidgets(), deps.getReconcileOptions?.() ?? {});
  };

  const capture = () => captureScene(canvas, deps.getWidgets());

  const commit = (): boolean => {
    if (disposed || loading > 0 || isSilenced(canvas) || !current()) return false;
    const canvasJson = serializeCanvas(canvas);
    const widgets = deps.getWidgets();
    const pushed = history.push({ objects: cloneJson(canvasJson.objects), widgets: cloneJson(widgets) });
    deps.onCommit?.({ canvasJson, widgets });
    return pushed;
  };

  const scheduleCommit = () => {
    if (commitQueued) return;
    commitQueued = true;
    Promise.resolve().then(() => { commitQueued = false; commit(); });
  };

  const runLoad = (job: NonNullable<typeof pending>) => {
    inFlight = true;
    loading++;
    const release = beginSilent(canvas);
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      try {
        if (job.widgets) deps.setWidgets(job.widgets);
        loading--;
        withoutEvents(canvas, () => reconcilePlaceholders(canvas, deps.getWidgets(), deps.getReconcileOptions?.() ?? {}));
        canvas.renderAll?.();
      } finally {
        release();
        inFlight = false;
        try { job.done?.(); } finally {
          const next = pending;
          pending = null;
          if (next && !disposed) runLoad(next);
        }
      }
    };
    timer = setTimeout(finish, deps.failsafeMs ?? 10000);
    try {
      if (!canvas.loadFromJSON) throw new Error('canvas.loadFromJSON missing');
      canvas.loadFromJSON(cloneJson(job.json), finish);
    } catch (err) {
      console.warn('Scene load failed:', err);
      finish();
    }
  };

  const loadCanvasJson = (json: FabricCanvasJson, widgets: WidgetMap | undefined, done?: () => void) => {
    const job = { json, widgets, done };
    if (inFlight) { pending = job; return; } // latest wins; runs after the in-flight load
    runLoad(job);
  };

  const applyScene = (scene: Scene, done?: () => void) =>
    loadCanvasJson(sceneToCanvasJson(scene), cloneJson(scene.widgets), done);

  const step = (dir: 'undo' | 'redo'): boolean => {
    if (disposed || loading > 0) return false;
    if (dir === 'undo') commit(); // flush uncommitted changes so Undo reverts the latest one
    const scene = dir === 'undo' ? history.undo() : history.redo();
    if (!scene) return false;
    applyScene(scene, () => { deps.onCommit?.({ canvasJson: serializeCanvas(canvas), widgets: deps.getWidgets() }); });
    return true;
  };

  return {
    canvas,
    history,
    isLoading: () => loading > 0,
    reconcile,
    capture,
    commit,
    scheduleCommit,
    undo: () => step('undo'),
    redo: () => step('redo'),
    applyScene,
    loadCanvasJson,
    clearAll() {
      withoutEvents(canvas, () => { canvas.clear?.(); deps.setWidgets({} as Record<string, DomElementState>); });
      reconcile();
      canvas.requestRenderAll?.();
      commit();
    },
    resetHistory(seed = true) {
      history.clear();
      if (seed) commit();
    },
    dispose() { disposed = true; pending = null; },
  };
}
