
import React, { useEffect, useRef, useState } from 'react';
import { getStroke } from 'perfect-freehand';
import { useStore } from '../store';
import { useAgentProcessor } from '../hooks/useAgentProcessor';
import { useCanvasDrop } from '../hooks/useCanvasDrop';
import { wheelZoomFactor, clampZoom, ZOOM_STEP, canScrollInDirection, computeFitTransform } from '../utils/canvasView';
import { getBoardContentBoundingBox } from '../utils/smartExport';
import { AgentCursor } from './AgentCursor';
import { DomOverlay } from './DomOverlay';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from '../utils/toast';
import { UploadCloud, FileText, Image as ImageIcon, Sparkles, AlertTriangle, RefreshCw } from 'lucide-react';
import { tween } from '../design/motion';
import { isKeyboardOwnedByControl, singleKeyShortcutsEnabled } from './a11y/keyboardTargets';
import { getFabric, hasFabric } from '../utils/fabricRuntime';
import {
  createSceneController, SceneController, serializeCanvas, migrateLegacyPage, isSilenced,
  registerScene, unregisterScene, readPlaceholderGeometry, removeObjects, isPlaceholder, selectPlaceholder,
  FabricCanvasJson,
} from '../utils/scene';

interface CanvasManagerProps {
  onCanvasReady: (canvas: any) => void;
}

export const CanvasManager: React.FC<CanvasManagerProps> = ({ onCanvasReady }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<any>(null);
  
  const addLog = useStore(state => state.addLog);
  const setViewport = useStore(state => state.setViewport);
  const setCursorPosition = useStore(state => state.setCursorPosition);
  const moveWidget = useStore(state => state.moveWidget);
  const deleteWidget = useStore(state => state.deleteWidget);
  
  const activeTool = useStore(state => state.activeTool);
  const isShapeFilled = useStore(state => state.isShapeFilled);
  const brushColor = useStore(state => state.brushColor);
  const brushWidth = useStore(state => state.brushWidth);
  const fontFamily = useStore(state => state.fontFamily);
  const fontSize = useStore(state => state.fontSize);
  const setActiveTool = useStore(state => state.setActiveTool);
  const currentPageIndex = useStore(state => state.currentPageIndex);
  const currentSessionId = useStore(state => state.currentSessionId);
  const sessionLoadTimestamp = useStore(state => state.sessionLoadTimestamp);
  const boardGeneration = useStore(state => state.boardGeneration);
  const isViewerUrl = useStore(state => state.isViewerUrl);
  // fabric is a global script (vendored); render a visible error instead of silently doing nothing when it is absent
  const [fabricState, setFabricState] = useState<'loading' | 'ready' | 'missing'>(
    hasFabric() ? 'ready' : 'loading'
  );
  const fabricReady = fabricState === 'ready';
  const prevPageIndex = useRef(currentPageIndex);
  const prevSessionId = useRef(currentSessionId);
  const prevLoadTimestamp = useRef(sessionLoadTimestamp);
  const prevGeneration = useRef(boardGeneration);
  const sceneRef = useRef<SceneController | null>(null);
  /** boardGeneration of the board the canvas currently shows (set when a page load completes). */
  const loadedGeneration = useRef(boardGeneration);

  // Wait briefly for the fabric global (script may still be loading); fall back to the vendored copy; then give up visibly
  useEffect(() => {
    if (fabricState === 'ready') return;
    let tries = 0;
    const id = setInterval(() => {
      if (hasFabric()) {
        setFabricState('ready');
        clearInterval(id);
        return;
      }
      tries++;
      if (tries === 6 && !document.querySelector('script[data-trido-fabric], script[src*="fabric"]')) {
        const s = document.createElement('script');
        s.src = '/vendor/fabric.min.js';
        s.async = true;
        s.setAttribute('data-trido-fabric', '');
        document.head.appendChild(s);
      }
      if (tries > 30) {
        setFabricState('missing');
        clearInterval(id);
      }
    }, 200);
    return () => clearInterval(id);
  }, [fabricState]);

  // Handle Page and Session Switching.
  // The store owns widgets: switching = save the leaving page's objects, then load the target page's objects +
  // widgets and reconcile placeholders, all inside the event guard (no store write-backs, no history pushes).
  useEffect(() => {
    const ctl = sceneRef.current;
    const canvas = fabricRef.current;
    if (!ctl || !canvas) return;

    if (prevPageIndex.current !== currentPageIndex || prevSessionId.current !== currentSessionId || prevLoadTimestamp.current !== sessionLoadTimestamp || prevGeneration.current !== boardGeneration) {
      const st = useStore.getState();
      // Same session, other page: save the leaving page. Only if the canvas really shows it (no load in flight):
      // otherwise the stored data of that page is still intact and must not be overwritten by a half-loaded canvas.
      if (
        prevSessionId.current === currentSessionId && prevPageIndex.current !== currentPageIndex &&
        prevLoadTimestamp.current === sessionLoadTimestamp &&
        !ctl.isLoading() && loadedGeneration.current === prevGeneration.current
      ) {
        const prevState = serializeCanvas(canvas);
        // The store already moved the leaving page's live widgets/mindmap into pages[prev] in the same update.
        const prevPageObj = st.pages[prevPageIndex.current];
        const prevDom = prevPageObj?.dom || {};
        const prevMindmap = prevPageObj?.mindmapNodes || [];
        try {
          const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
          st.updatePageData(prevPageIndex.current, prevState, prevDom, previewUrl, prevMindmap);
        } catch (e) {
          st.updatePageData(prevPageIndex.current, prevState, prevDom, undefined, prevMindmap);
        }
      }

      const generation = st.boardGeneration;
      const page = migrateLegacyPage(st.pages[currentPageIndex] || { canvas: {}, dom: {} });
      const json: FabricCanvasJson = page.canvas && Object.keys(page.canvas).length > 0 ? (page.canvas as FabricCanvasJson) : { version: '5.3.1', objects: [] };
      ctl.loadCanvasJson(json, page.dom || {}, () => {
        loadedGeneration.current = generation;
        canvas.backgroundColor = json.background || 'transparent';
        // Undo history restarts on every board/page change; seeded once the new page is in place.
        ctl.resetHistory(true);
      });

      prevPageIndex.current = currentPageIndex;
      prevSessionId.current = currentSessionId;
      prevLoadTimestamp.current = sessionLoadTimestamp;
      prevGeneration.current = boardGeneration;
    }
  }, [currentPageIndex, currentSessionId, sessionLoadTimestamp, boardGeneration, fabricReady]);

  useEffect(() => {
    if (!canvasRef.current || !fabricReady || !hasFabric()) return;
    const fab = getFabric();

    // --- CUSTOM CONTROLS (DELETE BUTTON ON SELECTION) ---
    const deleteIcon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18 6 6 18'/%3E%3Cpath d='m6 6 12 12'/%3E%3C/svg%3E";
    const img = document.createElement('img');
    img.src = deleteIcon;

    function renderIcon(ctx: CanvasRenderingContext2D, left: number, top: number, styleOverride: any, fabricObject: any) {
      if (fabricObject?.isDomPlaceholder) return; // Do NOT render duplicate red 'X' control on DOM widgets (they have their own titlebar close button)
      const size = 20;
      ctx.save();
      ctx.translate(left, top);
      ctx.rotate(fab.util.degreesToRadians(fabricObject.angle));
      
      // Draw background circle
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#ff4b4b';
      ctx.fill();
      
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
      ctx.restore();
    }

    function deleteObject(eventData: any, transform: any) {
      const target = transform.target;
      const canvas = target.canvas;
      const targets = target.type === 'activeSelection' ? target.getObjects() : [target];
      removeObjects(canvas, targets, deleteWidget);
      return true;
    }

    fab.Object.prototype.controls.deleteControl = new fab.Control({
      x: 0.5,
      y: -0.5,
      offsetY: -12,
      offsetX: 12,
      cursorStyle: 'pointer',
      mouseUpHandler: deleteObject,
      render: renderIcon,
      // @ts-ignore
      cornerSize: 28
    });

    const canvas: any = new fab.Canvas(canvasRef.current, {
      backgroundColor: 'transparent',
      selection: true,
      allowTouchScrolling: true,
      preserveObjectStacking: true,
      renderOnAddRemove: true,
      imageSmoothingEnabled: true,
      enableRetinaScaling: true,
      fireRightClick: true,
      stopContextMenu: true,
    });

    // Selection styling with generous touch hitbox and Trido brand identity
    fab.Object.prototype.set({
      transparentCorners: false,
      cornerColor: '#ffffff',
      cornerStrokeColor: '#1550aa',
      borderColor: '#1550aa',
      cornerSize: 12,
      touchCornerSize: 28,
      padding: 8,
      cornerStyle: 'circle',
      borderDashArray: [4, 4],
      borderScaleFactor: 2
    });

    fabricRef.current = canvas;
    const resizeCanvas = () => {
      if (!canvas || !canvas.lowerCanvasEl || !containerRef.current) return;
      const { clientWidth, clientHeight } = containerRef.current;
      canvas.setWidth(clientWidth);
      canvas.setHeight(clientHeight);
      canvas.requestRenderAll();
      setViewport(canvas.getZoom(), [...(canvas.viewportTransform || [1, 0, 0, 1, 0, 0])]);
    };
    
    let rafId = requestAnimationFrame(() => {
       resizeCanvas();
       if (containerRef.current) {
          setCursorPosition({ x: containerRef.current.clientWidth / 2, y: containerRef.current.clientHeight / 2 });
       }
    });

    let resizeTimeout: NodeJS.Timeout;
    const resizeObserver = new ResizeObserver(() => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        resizeCanvas();
      }, 50);
    });
    
    if (containerRef.current) {
       resizeObserver.observe(containerRef.current);
    }
    
    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('orientationchange', resizeCanvas);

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
        useStore.getState().saveCurrentSession().then(() => {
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
      if (charShortcuts && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(ZOOM_STEP); }
      if (charShortcuts && (e.key === '-' || e.key === '_')) { e.preventDefault(); zoomBy(1 / ZOOM_STEP); }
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
          canvas.width, canvas.height,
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

    canvas.on('mouse:down', function(opt: any) {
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

    canvas.on('mouse:move', function(opt: any) {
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

    canvas.on('mouse:up', function(opt: any) {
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
      if (useStore.getState().isViewerUrl) { if (!widget) e.preventDefault(); return; }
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
      let lx = e.clientX, ly = e.clientY;
      const move = (m: MouseEvent) => {
        const vpt = canvas.viewportTransform;
        vpt[4] += m.clientX - lx;
        vpt[5] += m.clientY - ly;
        lx = m.clientX; ly = m.clientY;
        canvas.setViewportTransform(vpt);
        setViewport(canvas.getZoom(), [...vpt]);
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    };
    stage?.addEventListener('mousedown', handleStagePanStart, { capture: true });
    // Middle-click would otherwise start browser autoscroll
    stage?.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

    canvas.on('touch:gesture', function(opt: any) {
      if (opt.e.touches && opt.e.touches.length === 2) {
         if (opt.self.state === "start") canvas.startZoom = canvas.getZoom();
         if (opt.self.state === "change") {
             let zoom = canvas.startZoom * opt.self.scale;
             zoom = Math.min(Math.max(zoom, 0.01), 20);
             const point = new fab.Point(opt.self.x, opt.self.y);
             canvas.zoomToPoint(point, zoom);
             setViewport(canvas.getZoom(), canvas.viewportTransform);
         }
      }
    });

    // ── Scene: the store owns widgets, placeholders are derived ────────────────────────────────────────────
    const ctl = createSceneController({
      canvas,
      getWidgets: () => useStore.getState().domElements,
      setWidgets: (w) => useStore.getState().setDomElements(w),
      isBoardCurrent: () => useStore.getState().boardGeneration === loadedGeneration.current,
      getReconcileOptions: () => {
        const st = useStore.getState();
        const interactive = !st.isViewerUrl && st.activeTool !== 'PENCIL' && st.activeTool !== 'ERASER';
        // Never touch a placeholder the user is dragging / scaling right now.
        const skipIds: string[] = [];
        const t = (canvas as any)._currentTransform?.target;
        if (t) (t.type === 'activeSelection' ? t.getObjects() : [t]).forEach((o: any) => { if (isPlaceholder(o)) skipIds.push(o.id); });
        return { interactive, skipIds };
      },
      onCommit: ({ canvasJson, widgets }) => {
        const st = useStore.getState();
        st.updatePageData(st.currentPageIndex, canvasJson, widgets);
        schedulePreview();
      },
    });
    sceneRef.current = ctl;
    registerScene(canvas, ctl);

    let savePreviewTimeout: any;
    const schedulePreview = () => {
      clearTimeout(savePreviewTimeout);
      savePreviewTimeout = setTimeout(() => {
        if (ctl.isLoading() || useStore.getState().boardGeneration !== loadedGeneration.current) return;
        try {
          const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
          const st = useStore.getState();
          st.updatePageData(st.currentPageIndex, serializeCanvas(canvas), st.domElements, previewUrl);
        } catch (e) {
          // Ignore
        }
      }, 1000);
    };

    // store -> fabric: whenever the widget map changes, reconcile placeholders (and note content for undo).
    const unsubscribeWidgets = useStore.subscribe((state, prev) => {
      if (state.domElements === prev.domElements) return;
      ctl.history.noteLive(state.domElements);
      if (isSilenced(canvas) || ctl.isLoading() || state.boardGeneration !== loadedGeneration.current) return;
      ctl.reconcile();
      // Structure changes (widget added / removed) are undoable entries; geometry drags commit at gesture end.
      const a = Object.keys(state.domElements), b = Object.keys(prev.domElements);
      if (a.length !== b.length || a.some(id => !prev.domElements[id])) ctl.scheduleCommit();
      triggerDebouncedSnapshot();
    });
    useStore.getState().setCommitHistory(() => ctl.commit());

    const handleRemoteRemove = (e: any) => {
      const id = e.detail?.id;
      if (!id) return;
      if (useStore.getState().domElements[id]) deleteWidget(id);
      else {
        const obj = canvas.getObjects().find((o: any) => o.id === id);
        if (obj) removeObjects(canvas, [obj], deleteWidget);
      }
    };
    window.addEventListener('removeCanvasObject', handleRemoteRemove);

    const handleClearCanvas = () => {
      // Explicit user action: remove the drawing AND every widget (one undoable step)
      ctl.clearAll();
      canvas.backgroundColor = 'transparent';
      canvas.requestRenderAll();
    };
    window.addEventListener('clearCanvas', handleClearCanvas);

    // Legacy events: widgets are created/moved/resized through the store and the reconciler follows.
    // These listeners only force a reconcile for callers that still dispatch them.
    const handleLegacyPlaceholderEvent = () => ctl.reconcile();
    window.addEventListener('addCanvasPlaceholder', handleLegacyPlaceholderEvent);

    // fabric -> store: ONLY user gestures on a placeholder, through one store action. Never deletes a widget.
    const placeholdersOf = (obj: any): any[] =>
      (obj.type === 'activeSelection' ? obj.getObjects() : [obj]).filter(isPlaceholder);

    const pushGeometry = (o: any, mode: 'live' | 'scaling' | 'final') => {
      if (isSilenced(canvas)) return;
      const g = readPlaceholderGeometry(o);
      if (mode === 'live') {
        moveWidget(o.id, { x: g.x, y: g.y, scaleX: 1, scaleY: 1, rotation: g.rotation });
        return;
      }
      moveWidget(o.id, {
        width: Math.max(250, Math.round(g.width)),
        height: Math.max(160, Math.round(g.height)),
        x: Math.round(g.x),
        y: Math.round(g.y),
        scaleX: 1,
        scaleY: 1,
        rotation: g.rotation,
      });
    };

    canvas.on('object:moving', (e: any) => {
      if (e.target) placeholdersOf(e.target).forEach(o => pushGeometry(o, 'live'));
    });

    canvas.on('object:scaling', (e: any) => {
      const obj = e.target;
      if (!obj) return;
      (obj.type === 'activeSelection' ? obj.getObjects() : [obj]).forEach((o: any) => {
        o.strokeUniform = true;
        o.noScaleCache = false;
        if (isPlaceholder(o)) pushGeometry(o, 'scaling');
      });
    });

    canvas.on('object:rotating', (e: any) => {
      if (e.target) placeholdersOf(e.target).forEach(o => pushGeometry(o, 'live'));
    });

    canvas.on('object:modified', (e: any) => {
      const obj = e.target;
      if (!obj || isSilenced(canvas)) return;
      const handleModified = (o: any) => {
        if (isPlaceholder(o)) {
          if (!o.group) {
            // Normalise scale into width/height (same rule as the widget frame): the store value is authoritative.
            o.set({
              width: Math.max(250, Math.round(o.width * o.scaleX)),
              height: Math.max(160, Math.round(o.height * o.scaleY)),
              scaleX: 1,
              scaleY: 1
            });
            o.setCoords();
          }
          pushGeometry(o, 'final');
        } else if (o.type === 'rect') {
          const finalWidth = Math.max(10, Math.round(o.width * o.scaleX));
          const finalHeight = Math.max(10, Math.round(o.height * o.scaleY));
          o.set({
            width: finalWidth,
            height: finalHeight,
            scaleX: 1,
            scaleY: 1,
            strokeUniform: true
          });
          o.setCoords();
          canvas.requestRenderAll();
        } else if (o.type === 'circle') {
          const finalRadius = Math.max(5, Math.round(o.radius * Math.max(o.scaleX, o.scaleY)));
          o.set({
            radius: finalRadius,
            scaleX: 1,
            scaleY: 1,
            strokeUniform: true
          });
          o.setCoords();
          canvas.requestRenderAll();
        }
      };
      if (obj.type === 'activeSelection') obj.getObjects().forEach((o: any) => handleModified(o));
      else handleModified(obj);
    });

    canvas.on('path:created', (e: any) => {
      const path = e.path;
      path.set({ id: `draw_${Date.now()}`, zIndex: 1 });

      const exp = useStore.getState().experimentalConfig;
      if (exp?.enabled && exp?.smoothInkingEnabled && path.path && path.path.length >= 4) {
        try {
          const points: [number, number][] = [];
          path.path.forEach((cmd: any) => {
            if (cmd[0] === 'M' || cmd[0] === 'L') {
              points.push([cmd[1], cmd[2]]);
            } else if (cmd[0] === 'Q') {
              points.push([cmd[1], cmd[2]]);
              points.push([cmd[3], cmd[4]]);
            }
          });

          if (points.length >= 3) {
            const strokeOutline = getStroke(points, {
              size: path.strokeWidth || 4,
              thinning: 0.5,
              smoothing: 0.7,
              streamline: 0.6
            });
            if (strokeOutline && strokeOutline.length) {
              const d = strokeOutline.reduce(
                (acc: any[], [x0, y0]: number[], i: number, arr: any[]) => {
                  const [x1, y1] = arr[(i + 1) % arr.length];
                  acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
                  return acc;
                },
                ['M', ...strokeOutline[0], 'Q']
              );
              d.push('Z');
              const svgD = d.join(' ');
              if (svgD) {
                const smoothPath = new fab.Path(svgD, {
                  fill: path.stroke || '#1e293b',
                  stroke: 'transparent',
                  id: path.id,
                  zIndex: 1,
                  selectable: true,
                  evented: true
                });
                canvas.remove(path);
                canvas.add(smoothPath);
                canvas.requestRenderAll();
              }
            }
          }
        } catch (err) {
          console.warn('Smooth inking fallback:', err);
        }
      }
    });

    // --- HISTORY (atomic { objects, widgets } entries; see utils/scene) ---
    // Any user-visible canvas change records an entry; programmatic changes (reconcile, loads) are guarded.
    const saveHistory = () => { ctl.commit(); };
    canvas.on('object:added', saveHistory);
    canvas.on('object:modified', saveHistory);
    canvas.on('object:removed', saveHistory);

    // Seed history with the board that is already on screen (page effect re-seeds on every board change).
    const initialPage = migrateLegacyPage(useStore.getState().pages[useStore.getState().currentPageIndex] || { canvas: {}, dom: {} });
    loadedGeneration.current = useStore.getState().boardGeneration;
    if (initialPage.canvas && Object.keys(initialPage.canvas).length > 0) {
      ctl.loadCanvasJson(initialPage.canvas as FabricCanvasJson, initialPage.dom || {}, () => ctl.resetHistory(true));
    } else {
      ctl.reconcile();
      setTimeout(() => ctl.resetHistory(true), 100);
    }

    useStore.getState().setUndoRedoFunctions(() => { ctl.undo(); }, () => { ctl.redo(); });

    // Set initial center coordinates
    const center = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    
    // Expose snapshot function on window for clean persistence
    const snapshotCurrentCanvas = () => {
      if (!canvas) return;
      // While a board/page load is in flight the canvas does not hold the current page: the store's data is intact, keep it.
      if (ctl.isLoading() || useStore.getState().boardGeneration !== loadedGeneration.current) return;
      const prevState = serializeCanvas(canvas);
      const prevDom = useStore.getState().domElements;
      const prevMindmap = useStore.getState().activeMindmapNodes;
      try {
        const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
        useStore.getState().updatePageData(useStore.getState().currentPageIndex, prevState, prevDom, previewUrl, prevMindmap);
      } catch (e) {
        useStore.getState().updatePageData(useStore.getState().currentPageIndex, prevState, prevDom, undefined, prevMindmap);
      }
    };

    (window as any).__snapshotCanvas = snapshotCurrentCanvas;

    // Debounced continuous auto-save whenever canvas content changes
    let autoSaveTimer: any = null;
    const triggerDebouncedSnapshot = () => {
      if (isSilenced(canvas)) return;
      clearTimeout(autoSaveTimer);
      autoSaveTimer = setTimeout(() => {
        snapshotCurrentCanvas();
      }, 1200);
    };

    canvas.on('object:modified', triggerDebouncedSnapshot);
    canvas.on('object:added', triggerDebouncedSnapshot);
    canvas.on('object:removed', triggerDebouncedSnapshot);

    // Dev/test introspection of the LIVE canvas (placeholders are not persisted any more).
    (window as any).__sceneState = () => ({
      objects: canvas.getObjects().map((o: any) => o.id),
      placeholders: canvas.getObjects().filter(isPlaceholder).map((o: any) => ({ id: o.id, left: o.left, top: o.top, width: o.width * o.scaleX, height: o.height * o.scaleY, angle: o.angle })),
      select: (id: string) => selectPlaceholder(canvas, id),
    });

    onCanvasReady(fabricRef);
    addLog('Pemetaan kanvas aktif.');

    return () => {
      cancelAnimationFrame(rafId);
      unsubscribeWidgets();
      clearTimeout(savePreviewTimeout);
      ctl.dispose();
      unregisterScene(canvas);
      sceneRef.current = null;
      delete (window as any).__sceneState;
      resizeObserver.disconnect();
      clearTimeout(resizeTimeout);
      clearTimeout(autoSaveTimer);
      delete (window as any).__snapshotCanvas;
      canvas.off('object:modified', triggerDebouncedSnapshot);
      canvas.off('object:added', triggerDebouncedSnapshot);
      canvas.off('object:removed', triggerDebouncedSnapshot);
      canvas.dispose();
      window.removeEventListener('resize', resizeCanvas);
      window.removeEventListener('orientationchange', resizeCanvas);
      stage?.removeEventListener('wheel', handleStageWheel, { capture: true } as EventListenerOptions);
      stage?.removeEventListener('mousedown', handleStagePanStart, { capture: true } as EventListenerOptions);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('removeCanvasObject', handleRemoteRemove);
      window.removeEventListener('clearCanvas', handleClearCanvas);
      window.removeEventListener('addCanvasPlaceholder', handleLegacyPlaceholderEvent);
    };
  }, [fabricReady]);

  useAgentProcessor(fabricRef);

  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;
    const fab = getFabric();
    
    canvas.freeDrawingBrush = new fab.PencilBrush(canvas);
    canvas.freeDrawingBrush.color = brushColor;
    canvas.freeDrawingBrush.width = brushWidth;
    canvas.freeDrawingBrush.decimate = 2.0; // ⚡ Real-time point simplification (Douglas-Peucker approximation)

    if (isViewerUrl) {
      canvas.isDrawingMode = false;
      canvas.selection = false;
      canvas.defaultCursor = 'default';
      canvas.getObjects().forEach(o => { o.selectable = false; o.evented = false; });
      canvas.requestRenderAll();
      return;
    }

    if (activeTool === 'ERASER') {
      canvas.isDrawingMode = true;
      canvas.selection = false;
      canvas.defaultCursor = 'cell';
      canvas.freeDrawingBrush = new fab.PencilBrush(canvas);
      // Eraser uses white/background color at large width
      canvas.freeDrawingBrush.color = '#ffffff';
      canvas.freeDrawingBrush.width = Math.max(brushWidth * 4, 20);
      canvas.freeDrawingBrush.decimate = 2.0; // ⚡ Real-time point simplification for eraser
      canvas.discardActiveObject();
      canvas.getObjects().forEach((o: any) => { o.selectable = false; o.evented = false; });
      canvas.requestRenderAll();
    } else if (activeTool === 'PENCIL') {
      canvas.isDrawingMode = true;
      canvas.selection = false;
      canvas.defaultCursor = 'crosshair';
      canvas.discardActiveObject();
      canvas.getObjects().forEach(o => { o.selectable = false; o.evented = false; });
      canvas.requestRenderAll();
    } else {
      canvas.isDrawingMode = false;
      canvas.selection = (activeTool === 'SELECT');
      canvas.defaultCursor = 'default';
      canvas.getObjects().forEach(o => { o.selectable = true; o.evented = true; });
    }

    if (activeTool === 'TEXT') {
       const center = canvas.getVpCenter();
       const text = new fab.IText('Tulis...', {
         left: center.x, top: center.y,
         fontFamily: fontFamily,
         fill: brushColor,
         fontSize: fontSize,
         fontWeight: 500,
         originX: 'center', originY: 'center',
         id: `text_${Date.now()}`
       });
       canvas.add(text);
       canvas.setActiveObject(text);
       text.enterEditing();
       text.selectAll();
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'RECTANGLE') {
       const center = canvas.getVpCenter();
       const rect = new fab.Rect({
         left: center.x, top: center.y,
         width: 120, height: 120,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         rx: 8, ry: 8,
         shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `rect_${Date.now()}`
       });
       canvas.add(rect);
       canvas.setActiveObject(rect);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'CIRCLE') {
       const center = canvas.getVpCenter();
       const circle = new fab.Circle({
         left: center.x, top: center.y,
         radius: 50,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `circle_${Date.now()}`
       });
       canvas.add(circle);
       canvas.setActiveObject(circle);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'TRIANGLE') {
       const center = canvas.getVpCenter();
       const triangle = new fab.Triangle({
         left: center.x, top: center.y,
         width: 110, height: 110,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `triangle_${Date.now()}`
       });
       canvas.add(triangle);
       canvas.setActiveObject(triangle);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'LINE') {
       const center = canvas.getVpCenter();
       const line = new fab.Line([center.x - 60, center.y, center.x + 60, center.y], {
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         originX: 'center', originY: 'center',
         id: `line_${Date.now()}`
       });
       canvas.add(line);
       canvas.setActiveObject(line);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'STAR') {
       const center = canvas.getVpCenter();
       const points = [];
       const numPoints = 5;
       const innerRadius = 20;
       const outerRadius = 50;
       for (let i = 0; i < numPoints * 2; i++) {
         const radius = i % 2 === 0 ? outerRadius : innerRadius;
         const angle = (Math.PI * i) / numPoints;
         points.push({
           x: radius * Math.sin(angle),
           y: -radius * Math.cos(angle)
         });
       }
       const star = new fab.Polygon(points, {
         left: center.x, top: center.y,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `star_${Date.now()}`
       });
       canvas.add(star);
       canvas.setActiveObject(star);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'POLYGON') {
       const center = canvas.getVpCenter();
       const points = [];
       const numPoints = 6; // Hexagon
       const radius = 50;
       for (let i = 0; i < numPoints; i++) {
         const angle = (Math.PI * 2 * i) / numPoints;
         points.push({
           x: radius * Math.cos(angle),
           y: radius * Math.sin(angle)
         });
       }
       const poly = new fab.Polygon(points, {
         left: center.x, top: center.y,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `poly_${Date.now()}`
       });
       canvas.add(poly);
       canvas.setActiveObject(poly);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
     } else if (activeTool === 'ARROW') {
       const center = canvas.getVpCenter();
       const arrowLine = new fab.Line([center.x - 80, center.y, center.x + 80, center.y], {
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, selectable: false, evented: false,
       });
       const arrowHead = new fab.Polygon([{ x: 0, y: -10 }, { x: 18, y: 0 }, { x: 0, y: 10 }], {
         fill: brushColor, left: center.x + 80, top: center.y, originX: 'center', originY: 'center', selectable: false, evented: false,
       });
       const arrowGrp = new fab.Group([arrowLine, arrowHead], { left: center.x, top: center.y, originX: 'center', originY: 'center', id: `arrow_${Date.now()}` });
       canvas.add(arrowGrp); canvas.setActiveObject(arrowGrp); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'DIAMOND') {
       const center = canvas.getVpCenter();
       const diamond = new fab.Polygon([{ x: 0, y: -60 }, { x: 60, y: 0 }, { x: 0, y: 60 }, { x: -60, y: 0 }], {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `diamond_${Date.now()}`
       });
       canvas.add(diamond); canvas.setActiveObject(diamond); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'SPEECH_BUBBLE') {
       const center = canvas.getVpCenter();
       const bubble = new fab.Path('M -70 -40 Q -70 -70 -40 -70 L 40 -70 Q 70 -70 70 -40 L 70 15 Q 70 45 40 45 L -10 45 L -30 70 L -20 45 L -40 45 Q -70 45 -70 15 Z', {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : '#fffde7',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `speech_${Date.now()}`
       });
       canvas.add(bubble); canvas.setActiveObject(bubble); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'HEART') {
       const center = canvas.getVpCenter();
       const heart = new fab.Path('M 0 25 C -5 20 -50 -5 -50 -25 C -50 -45 -25 -55 0 -30 C 25 -55 50 -45 50 -25 C 50 -5 5 20 0 25 Z', {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `heart_${Date.now()}`
       });
       canvas.add(heart); canvas.setActiveObject(heart); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'PENTAGON') {
       const center = canvas.getVpCenter();
       const r = 55;
       const pentPts = [];
       for (let i = 0; i < 5; i++) {
         pentPts.push({ x: r * Math.cos(Math.PI * 2 * i / 5 - Math.PI / 2), y: r * Math.sin(Math.PI * 2 * i / 5 - Math.PI / 2) });
       }
       const pent = new fab.Polygon(pentPts, {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `pentagon_${Date.now()}`
       });
       canvas.add(pent); canvas.setActiveObject(pent); canvas.requestRenderAll(); setActiveTool('SELECT');
     }

  }, [activeTool, isShapeFilled, brushColor, brushWidth, fontFamily, fontSize, setActiveTool, isViewerUrl, fabricReady]);

  // Update selected objects when props change: only touch the property that actually changed,
  // and never paint DOM-widget placeholders (that would draw a solid box under the widget).
  const prevStyleRef = useRef({ brushColor, fontFamily, fontSize });
  useEffect(() => {
    const prev = prevStyleRef.current;
    const colorChanged = prev.brushColor !== brushColor;
    const fontFamilyChanged = prev.fontFamily !== fontFamily;
    const fontSizeChanged = prev.fontSize !== fontSize;
    prevStyleRef.current = { brushColor, fontFamily, fontSize };
    if (!fabricRef.current) return;
    if (!colorChanged && !fontFamilyChanged && !fontSizeChanged) return;
    const canvas = fabricRef.current;

    const activeObjects = canvas.getActiveObjects();
    activeObjects.forEach((obj: any) => {
      if (obj.isDomPlaceholder) return;
      const isText = obj.type === 'i-text' || obj.type === 'text' || obj.type === 'textbox';
      if (isText) {
        if (fontFamilyChanged) obj.set({ fontFamily });
        if (fontSizeChanged) obj.set({ fontSize });
        if (colorChanged) obj.set({ fill: brushColor });
      } else if (colorChanged && obj.type !== 'image') {
        if (obj.stroke !== undefined && obj.stroke !== null) obj.set({ stroke: brushColor });
        if (obj.fill !== undefined && obj.fill !== null && obj.fill !== 'transparent' && typeof obj.fill === 'string') obj.set({ fill: brushColor });
      }
    });
    canvas.requestRenderAll();
  }, [brushColor, fontFamily, fontSize]);

  const { isDraggingOver, handleDragOver, handleDragLeave, handleDrop } = useCanvasDrop(fabricRef, containerRef);

  return (
    <div
      ref={containerRef}
      id="smartboard-stage-container"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="absolute inset-0 overflow-hidden bg-transparent rounded-2xl border-none"
    >
      <canvas ref={canvasRef} className="block" />
      {fabricState === 'missing' && (
        <div role="alert" className="absolute inset-0 z-40 flex items-center justify-center bg-white/90 p-6">
          <div className="max-w-md rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center text-rose-800 shadow-lg">
            <AlertTriangle className="mx-auto mb-2 text-rose-600" size={28} />
            <div className="font-bold text-sm mb-1">Kanvas tidak dapat dimuat</div>
            <p className="text-xs leading-relaxed mb-3">
              Pustaka gambar (fabric.js) gagal dimuat. Periksa koneksi internet atau pasang ulang aplikasi, lalu coba lagi.
            </p>
            <button
              onClick={() => setFabricState('loading')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer"
            >
              <RefreshCw size={12} /> Coba Lagi
            </button>
          </div>
        </div>
      )}
      <DomOverlay />
      <AgentCursor />

      {/* Drag & Drop Visual Dropzone Overlay */}
      <AnimatePresence>
        {isDraggingOver && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={tween.fast}
            className="absolute inset-4 z-50 pointer-events-none rounded-sheet border-3 border-dashed border-trido/50 bg-trido/5 backdrop-blur-md flex flex-col items-center justify-center gap-4 text-ink shadow-2xl"
          >
            <div className="w-16 h-16 rounded-sheet bg-trido text-white flex items-center justify-center shadow-lg shadow-trido/30 animate-bounce">
              <UploadCloud size={32} />
            </div>
            <div className="text-center space-y-1">
              <h3 className="font-display text-xl font-extrabold text-ink font-sans">
                Lepaskan File di Kanvas
              </h3>
              <p className="text-xs text-trido-deep font-medium max-w-sm">
                Tarik gambar (.png, .jpg), dokumen (.pdf, .docx), atau catatan (.md) untuk ditaruh langsung ke posisi kursor.
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-bold text-trido bg-white/80 px-4 py-1.5 rounded-full border border-trido/20">
              <span className="flex items-center gap-1"><ImageIcon size={12} /> Gambar</span>
              <span>•</span>
              <span className="flex items-center gap-1"><Sparkles size={12} /> Mermaid Mindmap</span>
              <span>•</span>
              <span className="flex items-center gap-1"><FileText size={12} /> Dokumen</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
