import type React from 'react';
import { useStore } from '../../store';
import {
  wheelZoomFactor,
  clampZoom,
  ZOOM_STEP,
  canScrollInDirection,
  computeFitTransform,
} from '../../utils/canvasView';
import { getBoardContentBoundingBox } from '../../utils/smartExport';
import { toast } from '../../utils/toast';
import { isKeyboardOwnedByControl, singleKeyShortcutsEnabled } from '../../components/a11y/keyboardTargets';
import { removeObjects } from '../../utils/scene';

export interface NavigationDeps {
  canvas: any;
  fab: any;
  containerRef: React.RefObject<HTMLDivElement | null>;
  setViewport: (zoom: number, transform: number[]) => void;
  addLog: (log: string) => void;
  deleteWidget: (id: string) => void;
}

/**
 * Pan / zoom (mouse, wheel, touch, Space-drag), keyboard shortcuts (save, zoom, fit, delete) and the stage-level
 * wheel/pan capture over DOM widgets. Returns the disposer for the window / stage listeners.
 */
export const installNavigation = ({
  canvas,
  fab,
  containerRef,
  setViewport,
  addLog,
  deleteWidget,
}: NavigationDeps): (() => void) => {
  // --- NAVIGATION LOGIC (PAN & ZOOM) ---
  let isPanning = false;
  let isSpaceDown = false;
  let lastPosX: number;
  let lastPosY: number;

  const handleKeyDown = (e: KeyboardEvent) => {
    // Never hijack keys while the user types, operates a select/slider, or is inside a dialog / widget (a11y)
    if (isKeyboardOwnedByControl(e.target) || isKeyboardOwnedByControl(document.activeElement)) return;
    if (useStore.getState().isViewerUrl) return;

    // Quick Save (Ctrl+S / Cmd+S)
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      useStore
        .getState()
        .saveCurrentSession()
        .then(() => {
          toast.success('Papan tersimpan ke database lokal (Ctrl+S)');
        });
      return;
    }

    if (e.code === 'Space') {
      isSpaceDown = true;
      canvas.defaultCursor = 'grab';
      canvas.selection = false;
      canvas.requestRenderAll();
    }

    // Zoom Keyboard Shortcuts (+ / - / 0, also with Ctrl/Cmd so the browser page-zoom never fights the board)
    const zoomBy = (factor: number) => {
      canvas.zoomToPoint({ x: canvas.width / 2, y: canvas.height / 2 }, clampZoom(canvas.getZoom() * factor));
      setViewport(canvas.getZoom(), [...canvas.viewportTransform]);
    };
    const charShortcuts = singleKeyShortcutsEnabled() || e.ctrlKey || e.metaKey;
    if (charShortcuts && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      zoomBy(ZOOM_STEP);
    }
    if (charShortcuts && (e.key === '-' || e.key === '_')) {
      e.preventDefault();
      zoomBy(1 / ZOOM_STEP);
    }
    if (charShortcuts && e.key === '0') {
      e.preventDefault();
      canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
      canvas.setZoom(1);
      setViewport(1, [1, 0, 0, 1, 0, 0]);
    }
    if (singleKeyShortcutsEnabled() && e.key === '1' && !(e.ctrlKey || e.metaKey)) {
      // "1" = fit all content to screen
      const fit = computeFitTransform(
        getBoardContentBoundingBox(canvas, useStore.getState().domElements),
        canvas.width,
        canvas.height,
      );
      canvas.setViewportTransform(fit.transform);
      setViewport(fit.zoom, [...fit.transform]);
    }

    // Deletion
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const activeObj = canvas.getActiveObject();
      if (activeObj && activeObj.isEditing) return;
      const activeObjects = canvas.getActiveObjects();
      if (activeObjects.length > 0) {
        removeObjects(canvas, activeObjects, deleteWidget);
        addLog(`Menghapus ${activeObjects.length} objek.`);
      }
    }
  };

  const handleKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') {
      isSpaceDown = false;
      canvas.defaultCursor = 'default';
      if (useStore.getState().activeTool === 'SELECT') canvas.selection = true;
      canvas.requestRenderAll();
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);

  canvas.on('mouse:down', function (opt: any) {
    if (useStore.getState().isViewerUrl) return;
    const evt = opt.e;
    const isTouch = evt.touches && evt.touches.length === 1;
    const isRightClick = evt.button === 2;
    const isMiddleClick = evt.button === 1;

    // Pan triggers: Space+Drag, Right-click, Middle-click, or Touch-on-empty
    if (isSpaceDown || isRightClick || isMiddleClick || (isTouch && !opt.target)) {
      isPanning = true;
      canvas.selection = false;
      canvas.defaultCursor = 'grabbing';
      lastPosX = evt.clientX || (evt.touches && evt.touches[0].clientX);
      lastPosY = evt.clientY || (evt.touches && evt.touches[0].clientY);
      canvas.requestRenderAll();
      return;
    }
  });

  canvas.on('mouse:move', function (opt: any) {
    if (isPanning) {
      const e = opt.e;
      const currentX = e.clientX || (e.touches && e.touches[0].clientX);
      const currentY = e.clientY || (e.touches && e.touches[0].clientY);
      if (currentX === undefined || currentY === undefined) return;
      const vpt = canvas.viewportTransform;
      vpt[4] += currentX - lastPosX;
      vpt[5] += currentY - lastPosY;
      canvas.requestRenderAll();
      lastPosX = currentX;
      lastPosY = currentY;
      setViewport(canvas.getZoom(), [...vpt]);
    }
  });

  canvas.on('mouse:up', function (opt: any) {
    if (isPanning) {
      canvas.setViewportTransform(canvas.viewportTransform);
      isPanning = false;
      canvas.defaultCursor = isSpaceDown ? 'grab' : 'default';
      if (!isSpaceDown && useStore.getState().activeTool === 'SELECT') canvas.selection = true;
      canvas.requestRenderAll();
    }
  });

  // Zoom / pan over BOTH the canvas and DOM widgets. Widgets sit above the canvas, so a wheel
  // handler on the fabric canvas alone never fires over them — that made zooming "stick".
  // Capture phase on the stage container lets us decide first:
  //  • Ctrl/Cmd+wheel (and trackpad pinch) always zooms, page zoom is suppressed.
  //  • Plain wheel over a widget keeps scrolling the widget's content until it hits the end,
  //    then zooms the board instead of doing nothing.
  const stage = containerRef.current;
  const handleStageWheel = (e: WheelEvent) => {
    const target = e.target as Element | null;
    const widget = target?.closest?.('[data-widget-root]') ?? null;
    if (useStore.getState().isViewerUrl) {
      if (!widget) e.preventDefault();
      return;
    }
    const zoomIntent = e.ctrlKey || e.metaKey;
    if (widget && !zoomIntent && canScrollInDirection(target, widget, e.deltaY, e.deltaX)) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = stage!.getBoundingClientRect();
    canvas.zoomToPoint(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      clampZoom(canvas.getZoom() * wheelZoomFactor(e)),
    );
    setViewport(canvas.getZoom(), [...canvas.viewportTransform]);
  };
  stage?.addEventListener('wheel', handleStageWheel, { passive: false, capture: true });

  // Pan while the cursor is over a widget (middle button, or Space + drag) — fabric never sees those events.
  const handleStagePanStart = (e: MouseEvent) => {
    if (useStore.getState().isViewerUrl) return;
    const widget = (e.target as Element | null)?.closest?.('[data-widget-root]');
    if (!widget || !(e.button === 1 || (e.button === 0 && isSpaceDown))) return;
    e.preventDefault();
    e.stopPropagation();
    let lx = e.clientX,
      ly = e.clientY;
    const move = (m: MouseEvent) => {
      const vpt = canvas.viewportTransform;
      vpt[4] += m.clientX - lx;
      vpt[5] += m.clientY - ly;
      lx = m.clientX;
      ly = m.clientY;
      canvas.setViewportTransform(vpt);
      setViewport(canvas.getZoom(), [...vpt]);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  stage?.addEventListener('mousedown', handleStagePanStart, { capture: true });
  // Middle-click would otherwise start browser autoscroll
  stage?.addEventListener('auxclick', (e) => {
    if (e.button === 1) e.preventDefault();
  });

  canvas.on('touch:gesture', function (opt: any) {
    if (opt.e.touches && opt.e.touches.length === 2) {
      if (opt.self.state === 'start') canvas.startZoom = canvas.getZoom();
      if (opt.self.state === 'change') {
        let zoom = canvas.startZoom * opt.self.scale;
        zoom = Math.min(Math.max(zoom, 0.01), 20);
        const point = new fab.Point(opt.self.x, opt.self.y);
        canvas.zoomToPoint(point, zoom);
        setViewport(canvas.getZoom(), canvas.viewportTransform);
      }
    }
  });
  return () => {
    stage?.removeEventListener('wheel', handleStageWheel, { capture: true } as EventListenerOptions);
    stage?.removeEventListener('mousedown', handleStagePanStart, { capture: true } as EventListenerOptions);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
  };
};
