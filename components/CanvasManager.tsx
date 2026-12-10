
import React, { useEffect, useRef, useState } from 'react';
import { getStroke } from 'perfect-freehand';
import { useStore } from '../store';
import { useScreens } from '../services/screens';
import { useAgentProcessor } from '../hooks/useAgentProcessor';
import { useCanvasDrop } from '../hooks/useCanvasDrop';
import { wheelZoomFactor, clampZoom, ZOOM_STEP, canScrollInDirection, computeFitTransform } from '../utils/canvasView';
import { getBoardContentBoundingBox } from '../utils/smartExport';
import { ERASER_INK } from '../services/lesson';
import { AgentCursor } from './AgentCursor';
import { DomOverlay } from './DomOverlay';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from '../utils/toast';
import { UploadCloud, FileText, Image as ImageIcon, Sparkles, AlertTriangle, RefreshCw } from 'lucide-react';
import { tween } from '../design/motion';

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
  const updateDomElement = useStore(state => state.updateDomElement);
  const removeDomElement = useStore(state => state.removeDomElement);
  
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
  const isViewerUrl = useStore(state => state.isViewerUrl);
  // fabric is a global script (vendored); render a visible error instead of silently doing nothing when it is absent
  const [fabricState, setFabricState] = useState<'loading' | 'ready' | 'missing'>(
    typeof window !== 'undefined' && (window as any).fabric ? 'ready' : 'loading'
  );
  const fabricReady = fabricState === 'ready';
  const prevPageIndex = useRef(currentPageIndex);
  const prevSessionId = useRef(currentSessionId);
  const prevLoadTimestamp = useRef(sessionLoadTimestamp);

  // Wait briefly for the fabric global (script may still be loading); fall back to the vendored copy; then give up visibly
  useEffect(() => {
    if (fabricState === 'ready') return;
    let tries = 0;
    const id = setInterval(() => {
      if ((window as any).fabric) {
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

  // Handle Page and Session Switching
  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;
    
    if (prevPageIndex.current !== currentPageIndex || prevSessionId.current !== currentSessionId || prevLoadTimestamp.current !== sessionLoadTimestamp) {
      // Suppress removal handlers / history / autosave BEFORE touching the canvas: clear() fires
      // object:removed for every object, which would otherwise delete widgets and overwrite the new page's data.
      canvas.__loadingPage = true;

      // If session is the same, save the previous page canvas & preview. The store already moved the previous
      // page's live dom/mindmap into pages[prev] in the same update that switched the index, so reuse that snapshot.
      if (prevSessionId.current === currentSessionId && prevPageIndex.current !== currentPageIndex && prevLoadTimestamp.current === sessionLoadTimestamp) {
        const prevState = canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']);
        const prevPageObj = useStore.getState().pages[prevPageIndex.current];
        const prevDom = prevPageObj?.dom || {};
        const prevMindmap = prevPageObj?.mindmapNodes || [];
        try {
          const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
          useStore.getState().updatePageData(prevPageIndex.current, prevState, prevDom, previewUrl, prevMindmap);
        } catch (e) {
          useStore.getState().updatePageData(prevPageIndex.current, prevState, prevDom, undefined, prevMindmap);
        }
      }

      // Load new state
      const newPageData = useStore.getState().pages[currentPageIndex] || { canvas: {}, dom: {} };

      canvas.clear();

      // Load DOM Elements
      useStore.getState().setDomElements(newPageData.dom || {});

      const finishLoad = () => {
        canvas.renderAll();
        canvas.__loadingPage = false;
        // We clear undo history when switching pages (simplest UX); re-seeded once the new page is in place
        if (canvas.__clearHistory) canvas.__clearHistory();
      };

      if (!newPageData.canvas || Object.keys(newPageData.canvas).length === 0) {
        canvas.backgroundColor = 'transparent';
        canvas.requestRenderAll();
        finishLoad();
      } else {
        canvas.loadFromJSON(newPageData.canvas, finishLoad);
      }

      prevPageIndex.current = currentPageIndex;
      prevSessionId.current = currentSessionId;
      prevLoadTimestamp.current = sessionLoadTimestamp;
    }
  }, [currentPageIndex, currentSessionId, sessionLoadTimestamp, fabricReady]);

  useEffect(() => {
    if (!canvasRef.current || !fabricReady || !window.fabric) return;

    // --- CUSTOM CONTROLS (DELETE BUTTON ON SELECTION) ---
    const deleteIcon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18 6 6 18'/%3E%3Cpath d='m6 6 12 12'/%3E%3C/svg%3E";
    const img = document.createElement('img');
    img.src = deleteIcon;

    function renderIcon(ctx: CanvasRenderingContext2D, left: number, top: number, styleOverride: any, fabricObject: any) {
      if (fabricObject?.isDomPlaceholder) return; // Do NOT render duplicate red 'X' control on DOM widgets (they have their own titlebar close button)
      const size = 20;
      ctx.save();
      ctx.translate(left, top);
      ctx.rotate(window.fabric.util.degreesToRadians(fabricObject.angle));
      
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
      if (target.type === 'activeSelection') {
        target.forEachObject((obj: any) => {
          canvas.remove(obj);
          if (obj.isDomPlaceholder) removeDomElement(obj.id);
        });
        canvas.discardActiveObject();
      } else {
        canvas.remove(target);
        if (target.isDomPlaceholder) removeDomElement(target.id);
      }
      canvas.requestRenderAll();
      return true;
    }

    window.fabric.Object.prototype.controls.deleteControl = new window.fabric.Control({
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

    const canvas = new window.fabric.Canvas(canvasRef.current, {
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
    window.fabric.Object.prototype.set({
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
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')) return;
      if (useStore.getState().isViewerUrl) return;
      // Keys pressed on a full-screen page must not delete or zoom the board behind it.
      if (useScreens.getState().screen && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) return;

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
      if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(ZOOM_STEP); }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); }
      if (e.key === '0') {
        e.preventDefault();
        canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
        canvas.setZoom(1);
        setViewport(1, [1, 0, 0, 1, 0, 0]);
      }
      if (e.key === '1' && !(e.ctrlKey || e.metaKey)) {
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
          activeObjects.forEach((obj: any) => {
            canvas.remove(obj);
            if (obj.isDomPlaceholder) removeDomElement(obj.id);
          });
          canvas.discardActiveObject().requestRenderAll();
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
             const point = new window.fabric.Point(opt.self.x, opt.self.y);
             canvas.zoomToPoint(point, zoom);
             setViewport(canvas.getZoom(), canvas.viewportTransform);
         }
      }
    });

    // Any loadFromJSON (undo/redo, socket sync, AI undo...) calls clear() which fires object:removed for every object.
    // Mark the canvas as bulk-loading until its callback fires so widgets are never deleted by that cascade.
    const originalLoadFromJSON = canvas.loadFromJSON.bind(canvas);
    canvas.loadFromJSON = (json: any, callback?: (...args: any[]) => void, reviver?: any) => {
      canvas.__bulkLoadDepth = (canvas.__bulkLoadDepth || 0) + 1;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        canvas.__bulkLoadDepth = Math.max(0, (canvas.__bulkLoadDepth || 1) - 1);
      };
      const failsafe = setTimeout(release, 10000);
      return originalLoadFromJSON(json, (...args: any[]) => {
        try { callback?.(...args); } finally { clearTimeout(failsafe); release(); }
      }, reviver);
    };
    const isBulkLoading = () => !!canvas.__loadingPage || (canvas.__bulkLoadDepth || 0) > 0;

    const handleRemoteRemove = (e: any) => {
      const id = e.detail?.id;
      if (!id) return;
      const obj = canvas.getObjects().find((o: any) => o.id === id);
      if (obj) {
        canvas.remove(obj);
        removeDomElement(id);
        canvas.requestRenderAll();
      }
    };
    window.addEventListener('removeCanvasObject', handleRemoteRemove);

    const handleClearCanvas = () => {
      // Explicit user action: remove the drawing AND every widget
      canvas.clear();
      useStore.getState().setDomElements({});
      canvas.backgroundColor = 'transparent';
      canvas.requestRenderAll();
    };
    window.addEventListener('clearCanvas', handleClearCanvas);

    let movePlaceholderRaf: number | null = null;
    // One redraw per frame, but remember every card that moved in it ("rapikan" moves them all).
    const pendingMoves = new Map<string, { x: number; y: number }>();
    const handleMovePlaceholder = (e: any) => {
      const { id, x, y } = e.detail || {};
      if (!id) return;
      pendingMoves.set(id, { x, y });
      if (movePlaceholderRaf) return;
      movePlaceholderRaf = requestAnimationFrame(() => {
        movePlaceholderRaf = null;
        canvas.getObjects().forEach((obj: any) => {
          const to = pendingMoves.get(obj.id);
          if (!to) return;
          obj.set({ left: to.x, top: to.y });
          obj.setCoords?.();
        });
        pendingMoves.clear();
        canvas.requestRenderAll();
      });
    };
    window.addEventListener('moveCanvasPlaceholder', handleMovePlaceholder);

    const handleResizePlaceholder = (e: any) => {
      const { id, width, height } = e.detail || {};
      if (!id || !width || !height) return;
      const obj = canvas.getObjects().find((o: any) => o.id === id);
      if (obj) {
        obj.set({ width, height, scaleX: 1, scaleY: 1 });
        obj.setCoords?.();
        canvas.requestRenderAll();
      }
    };
    window.addEventListener('resizeCanvasPlaceholder', handleResizePlaceholder);

    const ensurePlaceholder = ({ id, x, y, width = 400, height = 350 }: { id: string; x?: number; y?: number; width?: number; height?: number }) => {
      if (!id || !window.fabric) return;
      const existing = canvas.getObjects().find((o: any) => o.id === id);
      if (existing) return;
      const placeholder = new window.fabric.Rect({
        left: x ?? 960,
        top: y ?? 540,
        width,
        height,
        fill: 'rgba(0,0,0,0.001)',
        stroke: 'transparent',
        strokeWidth: 0,
        originX: 'center',
        originY: 'center',
        id,
        isDomPlaceholder: true,
        selectable: true,
        evented: true,
        hasControls: true,
        hasBorders: true,
      });
      canvas.add(placeholder);
      canvas.requestRenderAll();
    };
    const handleAddPlaceholder = (e: any) => ensurePlaceholder(e.detail || {});
    window.addEventListener('addCanvasPlaceholder', handleAddPlaceholder);

    const updateDomFromObject = (obj: any) => {
       if (obj.isDomPlaceholder) {
         updateDomElement(obj.id, {
           x: obj.left,
           y: obj.top,
           scaleX: 1,
           scaleY: 1,
           rotation: obj.angle,
         });
       }
    };

    canvas.on('object:moving', (e: any) => {
      const obj = e.target;
      if (!obj) return;
      if (obj.type === 'activeSelection') obj.getObjects().forEach((o: any) => updateDomFromObject(o));
      else updateDomFromObject(obj);
    });

    canvas.on('object:scaling', (e: any) => {
      const obj = e.target;
      if (!obj) return;
      
      const handleScaling = (o: any) => {
        o.strokeUniform = true;
        o.noScaleCache = false;
        if (o.isDomPlaceholder) {
          const currentWidth = Math.max(250, Math.round(o.width * o.scaleX));
          const currentHeight = Math.max(160, Math.round(o.height * o.scaleY));
          updateDomElement(o.id, {
            width: currentWidth,
            height: currentHeight,
            x: Math.round(o.left),
            y: Math.round(o.top),
            scaleX: 1,
            scaleY: 1,
            rotation: o.angle
          });
        } else {
          updateDomFromObject(o);
        }
      };

      if (obj.type === 'activeSelection') obj.getObjects().forEach((o: any) => handleScaling(o));
      else handleScaling(obj);
    });

    canvas.on('object:modified', (e: any) => {
      const obj = e.target;
      if (!obj) return;
      const handleModified = (o: any) => {
        if (o.isDomPlaceholder) {
          const finalWidth = Math.max(250, Math.round(o.width * o.scaleX));
          const finalHeight = Math.max(160, Math.round(o.height * o.scaleY));
          o.set({
            width: finalWidth,
            height: finalHeight,
            scaleX: 1,
            scaleY: 1
          });
          o.setCoords();
          updateDomElement(o.id, {
            width: finalWidth,
            height: finalHeight,
            x: Math.round(o.left),
            y: Math.round(o.top),
            scaleX: 1,
            scaleY: 1,
            rotation: o.angle
          });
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

    canvas.on('object:rotating', (e: any) => {
      const obj = e.target;
      if (!obj) return;
      if (obj.type === 'activeSelection') obj.getObjects().forEach((o: any) => updateDomFromObject(o));
      else updateDomFromObject(obj);
    });

    // History flag lives here (declared before first use) so the removal handler can honour it
    let isHistoryUpdating = false;

    canvas.on('object:removed', (e: any) => {
      const obj = e.target;
      // Skip during undo/redo, page switches and bulk loads: those re-create the placeholders afterwards,
      // and only an explicit user delete (delete control / Delete key / widget close button) may remove a widget.
      if (isHistoryUpdating || isBulkLoading()) return;
      if (obj && obj.isDomPlaceholder) removeDomElement(obj.id);
    });
    
    // Ink lives above the cards, so the eraser must remove ink, not paint white over a card.
    // Also fixes strokes saved before this, which were white and at least 20 px wide.
    canvas.on('object:added', (e: any) => {
      const o = e.target;
      if (o?.type === 'path' && o.stroke === ERASER_INK && o.strokeWidth >= 20) o.set('globalCompositeOperation', 'destination-out');
      if (o?.isDomPlaceholder) o.set({ stroke: 'transparent' });
    });

    canvas.on('path:created', (e: any) => {
      const path = e.path;
      path.set({ id: `draw_${Date.now()}`, zIndex: 1 });
      const erasing = useStore.getState().activeTool === 'ERASER';
      if (erasing) {
        path.set({ globalCompositeOperation: 'destination-out', selectable: false, evented: false });
        canvas.requestRenderAll();
        return;
      }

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
                const smoothPath = new window.fabric.Path(svgD, {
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

    // --- HISTORY LOGIC ---
    let history: string[] = [];
    let redoStack: string[] = [];

    canvas.__clearHistory = () => {
       history = [];
       redoStack = [];
       setTimeout(saveHistory, 100);
    };

    let savePreviewTimeout: any;

    const saveHistory = () => {
      if (isHistoryUpdating || canvas.__loadingPage) return;
      const json = JSON.stringify(canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']));
      if (history.length === 0 || history[history.length - 1] !== json) {
        history.push(json);
        if (history.length > 50) history.shift();
        redoStack = [];
      }
      // Also update the store page data on every action
      useStore.getState().updatePageData(
        useStore.getState().currentPageIndex, 
        canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']), 
        useStore.getState().domElements
      );
      
      // Debounce preview generation
      clearTimeout(savePreviewTimeout);
      savePreviewTimeout = setTimeout(() => {
        try {
          const previewUrl = canvas.toDataURL({ format: 'png', multiplier: 0.2 });
          useStore.getState().updatePageData(
            useStore.getState().currentPageIndex,
            canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']),
            useStore.getState().domElements,
            previewUrl
          );
        } catch (e) {
          // Ignore
        }
      }, 1000);
    };

    canvas.on('object:added', () => saveHistory());
    canvas.on('object:modified', () => saveHistory());
    canvas.on('object:removed', () => saveHistory());
    
    // Initial state save
    setTimeout(saveHistory, 100);

    // After undo/redo the restored JSON may not contain placeholders for widgets created later (or may contain
    // placeholders of widgets deleted since). Reconcile against the store WITHOUT deleting any widget.
    const reconcileWidgets = () => {
      const dom = useStore.getState().domElements;
      Object.values(dom).forEach((el) => {
        ensurePlaceholder({ id: el.id, x: el.x, y: el.y, width: el.width, height: el.height });
        const obj = canvas.getObjects().find((o: any) => o.id === el.id);
        if (obj) {
          obj.set({ left: el.x, top: el.y, width: el.width, height: el.height, scaleX: 1, scaleY: 1, angle: el.rotation || 0 });
          obj.setCoords?.();
        }
      });
      // Orphan placeholders (their widget no longer exists) would be invisible, selectable ghosts
      canvas.getObjects()
        .filter((o: any) => o.isDomPlaceholder && !dom[o.id])
        .forEach((o: any) => canvas.remove(o));
    };

    const finishHistoryLoad = () => {
      reconcileWidgets(); // still inside isHistoryUpdating so it neither deletes widgets nor pollutes history
      canvas.renderAll();
      isHistoryUpdating = false;
    };

    const undoCanvas = () => {
      if (history.length > 1 && !isHistoryUpdating) {
        isHistoryUpdating = true;
        redoStack.push(history.pop()!); // Current state goes to redo
        const prevState = history[history.length - 1]; // We don't pop the prev state, it remains active
        canvas.loadFromJSON(prevState, finishHistoryLoad);
      }
    };

    const redoCanvas = () => {
      if (redoStack.length > 0 && !isHistoryUpdating) {
        isHistoryUpdating = true;
        const nextState = redoStack.pop()!;
        history.push(nextState);
        canvas.loadFromJSON(nextState, finishHistoryLoad);
      }
    };

    useStore.getState().setUndoRedoFunctions(undoCanvas, redoCanvas);

    // Set initial center coordinates
    const center = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    
    // Expose snapshot function on window for clean persistence
    const snapshotCurrentCanvas = () => {
      if (!canvas) return;
      const prevState = canvas.toJSON(['id', 'zIndex', 'isDomPlaceholder']);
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
      clearTimeout(autoSaveTimer);
      autoSaveTimer = setTimeout(() => {
        snapshotCurrentCanvas();
      }, 1200);
    };

    canvas.on('object:modified', triggerDebouncedSnapshot);
    canvas.on('object:added', triggerDebouncedSnapshot);
    canvas.on('object:removed', triggerDebouncedSnapshot);

    onCanvasReady(fabricRef);
    addLog('Pemetaan kanvas aktif.');

    return () => {
      cancelAnimationFrame(rafId);
      if (movePlaceholderRaf) cancelAnimationFrame(movePlaceholderRaf);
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
      window.removeEventListener('moveCanvasPlaceholder', handleMovePlaceholder);
      window.removeEventListener('resizeCanvasPlaceholder', handleResizePlaceholder);
      window.removeEventListener('addCanvasPlaceholder', handleAddPlaceholder);
    };
  }, [fabricReady]);

  useAgentProcessor(fabricRef);

  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;
    
    canvas.freeDrawingBrush = new window.fabric.PencilBrush(canvas);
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
      canvas.freeDrawingBrush = new window.fabric.PencilBrush(canvas);
      // Eraser uses white/background color at large width
      canvas.freeDrawingBrush.color = ERASER_INK;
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
       const text = new window.fabric.IText('Tulis...', {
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
       const rect = new window.fabric.Rect({
         left: center.x, top: center.y,
         width: 120, height: 120,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         rx: 8, ry: 8,
         shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `rect_${Date.now()}`
       });
       canvas.add(rect);
       canvas.setActiveObject(rect);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'CIRCLE') {
       const center = canvas.getVpCenter();
       const circle = new window.fabric.Circle({
         left: center.x, top: center.y,
         radius: 50,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `circle_${Date.now()}`
       });
       canvas.add(circle);
       canvas.setActiveObject(circle);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'TRIANGLE') {
       const center = canvas.getVpCenter();
       const triangle = new window.fabric.Triangle({
         left: center.x, top: center.y,
         width: 110, height: 110,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `triangle_${Date.now()}`
       });
       canvas.add(triangle);
       canvas.setActiveObject(triangle);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
    } else if (activeTool === 'LINE') {
       const center = canvas.getVpCenter();
       const line = new window.fabric.Line([center.x - 60, center.y, center.x + 60, center.y], {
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
       const star = new window.fabric.Polygon(points, {
         left: center.x, top: center.y,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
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
       const poly = new window.fabric.Polygon(points, {
         left: center.x, top: center.y,
         fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor,
         strokeWidth: brushWidth,
         strokeUniform: true,
         noScaleCache: false,
         shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center',
         id: `poly_${Date.now()}`
       });
       canvas.add(poly);
       canvas.setActiveObject(poly);
       canvas.requestRenderAll();
       setActiveTool('SELECT');
     } else if (activeTool === 'ARROW') {
       const center = canvas.getVpCenter();
       const arrowLine = new window.fabric.Line([center.x - 80, center.y, center.x + 80, center.y], {
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, selectable: false, evented: false,
       });
       const arrowHead = new window.fabric.Polygon([{ x: 0, y: -10 }, { x: 18, y: 0 }, { x: 0, y: 10 }], {
         fill: brushColor, left: center.x + 80, top: center.y, originX: 'center', originY: 'center', selectable: false, evented: false,
       });
       const arrowGrp = new window.fabric.Group([arrowLine, arrowHead], { left: center.x, top: center.y, originX: 'center', originY: 'center', id: `arrow_${Date.now()}` });
       canvas.add(arrowGrp); canvas.setActiveObject(arrowGrp); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'DIAMOND') {
       const center = canvas.getVpCenter();
       const diamond = new window.fabric.Polygon([{ x: 0, y: -60 }, { x: 60, y: 0 }, { x: 0, y: 60 }, { x: -60, y: 0 }], {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `diamond_${Date.now()}`
       });
       canvas.add(diamond); canvas.setActiveObject(diamond); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'SPEECH_BUBBLE') {
       const center = canvas.getVpCenter();
       const bubble = new window.fabric.Path('M -70 -40 Q -70 -70 -40 -70 L 40 -70 Q 70 -70 70 -40 L 70 15 Q 70 45 40 45 L -10 45 L -30 70 L -20 45 L -40 45 Q -70 45 -70 15 Z', {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : '#fffde7',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
         originX: 'center', originY: 'center', id: `speech_${Date.now()}`
       });
       canvas.add(bubble); canvas.setActiveObject(bubble); canvas.requestRenderAll(); setActiveTool('SELECT');
     } else if (activeTool === 'HEART') {
       const center = canvas.getVpCenter();
       const heart = new window.fabric.Path('M 0 25 C -5 20 -50 -5 -50 -25 C -50 -45 -25 -55 0 -30 C 25 -55 50 -45 50 -25 C 50 -5 5 20 0 25 Z', {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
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
       const pent = new window.fabric.Polygon(pentPts, {
         left: center.x, top: center.y, fill: isShapeFilled ? brushColor : 'transparent',
         stroke: brushColor, strokeWidth: brushWidth, strokeUniform: true, noScaleCache: false, shadow: new window.fabric.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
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
            <div className="flex items-center gap-3 text-xs font-bold text-trido bg-white/80 px-4 py-1.5 rounded-full border border-trido/20">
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
