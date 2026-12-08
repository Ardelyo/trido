import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { DomElementState } from '../types';
import { QuizMultipleChoice } from './quiz/QuizMultipleChoice';
import { QuizEssay } from './quiz/QuizEssay';
import { QuizTrueFalse } from './quiz/QuizTrueFalse';
import { QuizDragMatch } from './quiz/QuizDragMatch';
import { DocumentBlock } from './DocumentBlock';
import { TimerTool } from './TimerTool';
import { CalculatorTool } from './CalculatorTool';
import { AppBuilderTool } from './AppBuilderTool';
import { FlashcardTool } from './FlashcardTool';
import { QuizApp } from './quiz/QuizApp';
import { MarkmapTool } from './MarkmapTool';
import { MermaidTool } from './MermaidTool';
import { AttendanceTool } from './AttendanceTool';
import { TodoListTool } from './TodoListTool';
import { SpinWheelTool } from './SpinWheelTool';
import { ScoreboardTool } from './ScoreboardTool';
import { MathGraphTool } from './MathGraphTool';
import {
  Printer, Maximize2, Minimize2, X, Download, FileText, Globe,
  Code, Compass, BookOpen, Clock, Calculator, HelpCircle, Layers, Sparkles, Users, SquareCheckBig,
  Image as ImageIcon, Copy, GripVertical
} from 'lucide-react';
import {
  triggerPrintComponent,
  printCleanDocument,
  exportDocumentAsHtml,
  exportDocumentAsMarkdown,
  exportInteractiveAppAsHtml,
  exportQuizAsPrintableWorksheet,
  exportComponentAsPNG,
  copyComponentAsImage,
  downloadFile,
  slugify
} from '../utils/smartExport';
import { toast } from '../utils/toast';
import { sanitizeWidgetHtml } from '../utils/sanitizeHtml';
import { normalizeWidgetConfig } from '../utils/widgetConfig';
import { WidgetErrorBoundary } from './ErrorBoundary';
import { ConfirmDialog } from './ConfirmDialog';
import { useFocusTrap } from './a11y/useFocusTrap';
import { announce } from './a11y/announce';
import { useA11yLabels } from './a11y/labels';

type DragState = { id: string; startMouseX: number; startMouseY: number; startElX: number; startElY: number };
type ResizeState = { id: string; startMouseX: number; startMouseY: number; startWidth: number; startHeight: number };

/** Sanitised HTML block (memoised so DOMPurify only runs when the markup changes). */
const SanitizedHtml: React.FC<{ html?: string }> = ({ html }) => {
  const clean = useMemo(() => sanitizeWidgetHtml(html), [html]);
  return <div className="w-full h-full" dangerouslySetInnerHTML={{ __html: clean }} />;
};

const getComponentIcon = (type?: string) => {
  switch (type) {
    case 'MARKDOWN_NOTE':
    case 'DOCUMENT_PAGE':
      return <BookOpen size={14} className="text-trido" />;
    case 'MARKMAP_MINDMAP':
      return <Compass size={14} className="text-trido" />;
    case 'MERMAID_DIAGRAM':
      return <Layers size={14} className="text-emerald-600" />;
    case 'INTERACTIVE_APP':
      return <Code size={14} className="text-purple-600" />;
    case 'TIMER':
      return <Clock size={14} className="text-amber-600" />;
    case 'CALCULATOR':
      return <Calculator size={14} className="text-slate-600" />;
    case 'ATTENDANCE':
    case 'PRESENSI':
      return <Users size={14} className="text-trido" />;
    case 'TODOLIST':
      return <SquareCheckBig size={14} className="text-emerald-600" />;
    default:
      if (type?.startsWith('QUIZ')) return <HelpCircle size={14} className="text-rose-600" />;
      return <Sparkles size={14} className="text-trido" />;
  }
};

const renderContent = (el: DomElementState) => {
  const config = normalizeWidgetConfig(el.config);
  if (el.componentType) {
    switch (el.componentType) {
      case 'QUIZ_MULTIPLE_CHOICE':
        return <QuizMultipleChoice config={config as any} />;
      case 'QUIZ_ESSAY':
        return <QuizEssay config={config as any} />;
      case 'QUIZ_TRUE_FALSE':
        return <QuizTrueFalse config={config as any} />;
      case 'QUIZ_DRAG_MATCH':
        return <QuizDragMatch config={config as any} />;
      case 'MARKDOWN_NOTE':
      case 'DOCUMENT_PAGE':
        return <DocumentBlock config={config as any} />;
      case 'TIMER':
        return <TimerTool config={config} />;
      case 'CALCULATOR':
        return <CalculatorTool />;
      case 'ATTENDANCE':
      case 'PRESENSI':
        return (
          <AttendanceTool
            config={config}
            onChange={(patch) => {
              // Read the freshest config at call time so rapid successive edits never clobber each other
              const current = useStore.getState().domElements[el.id]?.config;
              useStore.getState().updateDomElement(el.id, { config: { ...normalizeWidgetConfig(current), ...patch } });
            }}
          />
        );
      case 'TODOLIST':
        return (
          <TodoListTool
            config={config}
            onChange={(tasks) => {
              const current = useStore.getState().domElements[el.id]?.config;
              useStore.getState().updateDomElement(el.id, { config: { ...normalizeWidgetConfig(current), tasks } });
            }}
          />
        );
      case 'SPIN_WHEEL':
      case 'RODA_ACAK':
        return <SpinWheelTool config={config as any} />;
      case 'SCOREBOARD':
      case 'PAPAN_SKOR':
        return <ScoreboardTool config={config as any} />;
      case 'MATH_GRAPH':
      case 'GRAFIK_MATEMATIKA':
        return <MathGraphTool config={config as any} />;
      case 'FLASHCARD':
        return <FlashcardTool config={config as any} />;
      case 'MARKMAP_MINDMAP':
        if (config.markdown && !config.code) {
          return <MarkmapTool config={config} />;
        }
        return <MermaidTool id={el.id} config={config} />;
      case 'MERMAID_DIAGRAM':
        return <MermaidTool id={el.id} config={config} />;
      case 'INTERACTIVE_APP':
      case 'APP_BUILDER':
      case 'STEM_SIMULATION':
      case 'SIMULASI_FISIKA':
      case 'SIMULASI_KIMIA':
        return <AppBuilderTool config={config as any} />;
      case 'QUIZ_APP':
        return <QuizApp config={config} />;
      case 'IMAGE_URL':
        return (
          <div className="w-full h-full flex items-center justify-center bg-slate-50 p-3">
            <img
              src={typeof config.url === 'string' ? config.url : undefined}
              alt="Uploaded"
              className="max-w-full max-h-full object-contain rounded-lg"
            />
          </div>
        );
      default:
        return <SanitizedHtml html={el.html} />;
    }
  }
  return <SanitizedHtml html={el.html} />;
};

/** Moves a DOM node into a slot, preserving iframe/media state where the browser supports moveBefore. */
function moveInto(slot: HTMLElement, node: HTMLElement) {
  if (node.parentNode === slot) return;
  const anySlot = slot as any;
  if (node.isConnected && slot.isConnected && typeof anySlot.moveBefore === 'function') {
    try {
      anySlot.moveBefore(node, null);
      return;
    } catch { /* fall back to a regular (reloading) move */ }
  }
  slot.appendChild(node);
}

interface WidgetFrameProps {
  el: DomElementState;
  isFullscreen: boolean;
  isDragging: boolean;
  isResizing: boolean;
  isActing: boolean;
  viewportTransform: number[];
  onTitlebarPointerDown: (el: DomElementState, e: React.PointerEvent) => void;
  onResizePointerDown: (el: DomElementState, e: React.PointerEvent) => void;
  onEnterFullscreen: (id: string) => void;
  onExitFullscreen: () => void;
  onDelete: (id: string, e?: React.MouseEvent) => void;
  onExportPng: (el: DomElementState, e: React.MouseEvent) => void;
  onCopyImage: (el: DomElementState, e: React.MouseEvent) => void;
  onPrint: (el: DomElementState, e: React.MouseEvent) => void;
  onQuickExport: (el: DomElementState, e: React.MouseEvent) => void;
  /** Keyboard delete: asks for confirmation first. */
  onRequestDelete: (id: string) => void;
}

/**
 * One widget. The widget body is rendered exactly ONCE into a persistent host element (via a portal) and that host is
 * moved between the inline slot and the fullscreen slot, so React state (timers, attendance marks, quiz answers…)
 * survives entering/leaving fullscreen. Fullscreen chrome is mounted in a body-level portal so it can cover the whole app.
 */
const WidgetFrame: React.FC<WidgetFrameProps> = ({
  el, isFullscreen, isDragging, isResizing, isActing, viewportTransform,
  onTitlebarPointerDown, onResizePointerDown, onEnterFullscreen, onExitFullscreen,
  onDelete, onExportPng, onCopyImage, onPrint, onQuickExport, onRequestDelete,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  if (!hostRef.current && typeof document !== 'undefined') {
    const host = document.createElement('div');
    host.className = 'w-full h-full';
    host.setAttribute('data-widget-host', el.id);
    hostRef.current = host;
  }
  const inlineSlotRef = useRef<HTMLDivElement>(null);
  const fullscreenSlotRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const slot = isFullscreen ? fullscreenSlotRef.current : inlineSlotRef.current;
    if (host && slot) moveInto(slot, host);
  }, [isFullscreen]);

  useEffect(() => () => { hostRef.current?.remove(); }, []);

  const title = el.config?.title || el.componentType?.replace(/_/g, ' ') || 'KOMPONEN';
  const vt = viewportTransform;
  const w = el.width;
  const h = el.height;
  // World -> screen matrix applied per widget (no transformed ancestor, so fixed-position fullscreen is not trapped)
  const transform = `matrix(${vt.join(',')}) translate(${el.x}px, ${el.y}px) rotate(${el.rotation || 0}deg) translate(${-w / 2}px, ${-h / 2}px)`;

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const a11y = useA11yLabels();
  const fullscreenDialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(fullscreenDialogRef, isFullscreen, { onEscape: onExitFullscreen });
  const widgetLabel = `${a11y.widget}: ${title}`;

  /** Keyboard alternative to dragging: Arrow = move 10, Shift+Arrow = 50, Alt+Arrow = resize, Delete = remove. */
  const onWidgetKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // keys typed inside the widget belong to the widget
    if (e.ctrlKey || e.metaKey) return;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    if (arrows[e.key]) {
      e.preventDefault();
      e.stopPropagation();
      const [dx, dy] = arrows[e.key];
      const step = e.shiftKey ? 50 : 10;
      const cur = useStore.getState().domElements[el.id];
      if (!cur) return;
      if (e.altKey) {
        const width = Math.max(260, cur.width + dx * step);
        const height = Math.max(180, cur.height + dy * step);
        useStore.getState().updateDomElement(el.id, { width, height });
        window.dispatchEvent(new CustomEvent('resizeCanvasPlaceholder', { detail: { id: el.id, width, height } }));
        announce(`${a11y.widgetResized}: ${width} × ${height}`);
      } else {
        const x = cur.x + dx * step;
        const y = cur.y + dy * step;
        useStore.getState().updateDomElement(el.id, { x, y });
        window.dispatchEvent(new CustomEvent('moveCanvasPlaceholder', { detail: { id: el.id, x, y } }));
        announce(`${a11y.widgetMoved}: ${x}, ${y}`);
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      onRequestDelete(el.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onEnterFullscreen(el.id);
    }
  };

  return (
    <>
      <div
        data-widget-root=""
        data-widget-id={el.id}
        data-keyboard-owner=""
        role="group"
        tabIndex={isFullscreen ? -1 : 0}
        aria-label={widgetLabel}
        aria-roledescription="widget"
        aria-describedby={`widget-keys-${el.id}`}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Delete Enter"
        onKeyDown={onWidgetKeyDown}
        aria-hidden={isFullscreen ? true : undefined}
        className={`absolute flex flex-col overflow-hidden rounded-sheet bg-white border-2 will-change-transform select-none ${
          isActing ? 'opacity-50' : 'opacity-100'
        } ${
          isFullscreen ? 'invisible' : ''
        } ${
          isDragging
            ? 'shadow-[0_24px_70px_rgba(10,26,58,0.22)] border-trido z-40 ring-4 ring-trido/15'
            : 'shadow-[0_12px_45px_rgba(10,26,58,0.10)] border-slate-200/90 hover:border-slate-300'
        }`}
        style={{
          width: `${w}px`,
          height: `${h}px`,
          left: 0,
          top: 0,
          transform,
          transformOrigin: '0 0',
          backfaceVisibility: 'hidden',
          pointerEvents: isFullscreen ? 'none' : 'auto',
          transition: isDragging || isResizing ? 'none' : 'box-shadow 0.22s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease'
        }}
      >
        <span id={`widget-keys-${el.id}`} className="sr-only">{a11y.widgetKeys}</span>
        {/* Desktop Header / PC Window Titlebar with Generous Drag Area */}
        <div
          data-widget-chrome=""
          onPointerDown={(e) => onTitlebarPointerDown(el, e)}
          onDoubleClick={() => onEnterFullscreen(el.id)}
          style={{ touchAction: 'none' }}
          className={`flex h-12 w-full items-center justify-between px-3.5 border-b border-slate-200/80 shrink-0 select-none transition-colors cursor-grab active:cursor-grabbing touch-none ${
            isDragging ? 'bg-trido/10' : 'bg-slate-50/90 hover:bg-slate-100/90'
          }`}
          title={a11y.widgetDragHandle}
        >
          {/* Title & Icon & Drag Hitbox (Flex-1 so touching/clicking anywhere drags) */}
          <div className="flex-1 flex items-center gap-2.5 min-w-0 pr-3 py-1 cursor-grab active:cursor-grabbing">
            <div aria-hidden="true" className="flex items-center justify-center text-slate-500 group-hover:text-slate-600 shrink-0">
              <GripVertical size={16} />
            </div>
            <div aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-lg bg-white border border-slate-200 shadow-2xs shrink-0">
              {getComponentIcon(el.componentType)}
            </div>
            <div className="font-extrabold text-[12.5px] text-ink tracking-tight truncate font-sans">
              {title}
            </div>
          </div>

          {/* PC Window Actions: Minimalist & focused */}
          <div className="flex items-center gap-1 shrink-0 no-print" onPointerDown={stop}>
            <button
              type="button"
              onClick={() => onEnterFullscreen(el.id)}
              className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-200/70 text-slate-500 hover:text-trido transition cursor-pointer"
              title="Layar Penuh (Fokus)"
              aria-label={`${a11y.widgetFullscreen}: ${title}`}
            >
              <Maximize2 size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => onDelete(el.id, e)}
              className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition cursor-pointer"
              title="Tutup Komponen"
              aria-label={`${a11y.widgetClose}: ${title}`}
            >
              <X size={15} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Application Content (slot for the persistent widget host) */}
        <div className="relative flex-1 min-h-0 flex bg-white pointer-events-auto">
          <div
            id={`widget-${el.id}`}
            ref={inlineSlotRef}
            className="flex-1 min-w-0 bg-white relative overflow-auto"
          />
          {isActing && (
            <div className="absolute inset-0 z-50 bg-[#00f0ff]/5 flex items-center justify-center backdrop-blur-[1px]">
              <div className="bg-black/90 px-3 py-1 rounded border border-cyan-400/50 text-cyan-300 text-[10px] font-mono animate-pulse tracking-tighter">
                AGENT_INTERACTING...
              </div>
            </div>
          )}
        </div>

        {/* Tactile Corner Resize Handle */}
        <div
          onPointerDown={(e) => onResizePointerDown(el, e)}
          style={{ touchAction: 'none' }}
          role="presentation"
          className="absolute bottom-0 right-0 w-8 h-8 flex items-end justify-end p-1.5 cursor-nwse-resize z-40 select-none group/resize touch-none"
          title={a11y.widgetResizeHandle}
        >
          <div className="w-3.5 h-3.5 rounded-br-sm border-b-2 border-r-2 border-trido group-hover/resize:border-sun group-hover/resize:scale-125 transition-all" />
          {isResizing && (
            <div className="absolute -top-7 right-0 px-2 py-0.5 rounded-full bg-ink text-white text-[10px] font-mono font-bold whitespace-nowrap shadow-md pointer-events-none">
              {el.width} × {el.height}
            </div>
          )}
        </div>
      </div>

      {/* The single widget instance, portalled into the persistent host element */}
      {hostRef.current && createPortal(
        <WidgetErrorBoundary
          resetKey={el.config}
          label={title}
          onRemove={() => onDelete(el.id)}
        >
          {renderContent(el)}
        </WidgetErrorBoundary>,
        hostRef.current
      )}

      {/* ── TRUE FULLSCREEN PC FOCUS MODE OVERLAY (body-level portal, always mounted so the host can move without being destroyed) ── */}
      {typeof document !== 'undefined' && createPortal(
        <div
          className={isFullscreen
            ? 'fixed inset-0 z-[999999] flex items-center justify-center pointer-events-auto p-3 sm:p-6 lg:p-8 font-sans select-none'
            : 'hidden'}
        >
          {isFullscreen ? (
            <div
              aria-hidden="true"
              onClick={onExitFullscreen}
              className="fixed inset-0 bg-slate-950/80 backdrop-blur-md transition-opacity animate-in fade-in duration-200"
            />
          ) : null}

          <div
            ref={fullscreenDialogRef}
            role={isFullscreen ? 'dialog' : undefined}
            aria-modal={isFullscreen ? true : undefined}
            aria-label={isFullscreen ? `${a11y.widgetFullscreen}: ${title}` : undefined}
            tabIndex={-1}
            className="relative w-full h-full max-w-7xl max-h-[95vh] bg-white rounded-sheet shadow-[0_30px_100px_rgba(0,0,0,0.6)] border border-slate-200 flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 z-10"
          >
            {isFullscreen ? (
              <div className="flex h-14 px-6 items-center justify-between bg-slate-50 border-b border-slate-200/90 shrink-0 select-none">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white border border-slate-200 shadow-sm shrink-0">
                    {getComponentIcon(el.componentType)}
                  </div>
                  <div>
                    <h3 className="font-display font-extrabold text-sm sm:text-base text-ink tracking-tight truncate">
                      {title}
                    </h3>
                    <p className="text-[11px] text-slate-600 font-medium">Mode Fokus Layar Penuh (Tekan ESC untuk kembali)</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={(e) => onExportPng(el, e)}
                    className="px-3.5 min-h-11 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                    title="Unduh Gambar PNG HD Objek"
                  >
                    <ImageIcon size={14} /> Unduh PNG
                  </button>
                  <button
                    onClick={(e) => onCopyImage(el, e)}
                    className="px-3.5 min-h-11 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                    title="Salin Gambar ke Clipboard"
                  >
                    <Copy size={14} /> Salin Gambar
                  </button>
                  <button
                    onClick={(e) => onPrint(el, e)}
                    className="px-3.5 min-h-11 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                    title="Cetak Dokumen Bersih / PDF"
                  >
                    <Printer size={14} /> Cetak / PDF
                  </button>
                  <button
                    onClick={(e) => onQuickExport(el, e)}
                    className="px-3.5 min-h-11 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                    title="Unduh Berkas Mandiri"
                  >
                    <Download size={14} /> Unduh Berkas
                  </button>
                  <button
                    onClick={onExitFullscreen}
                    type="button"
                    className="w-11 h-11 flex items-center justify-center rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 transition cursor-pointer ml-1"
                    title="Keluar Layar Penuh (ESC)"
                    aria-label="Keluar Layar Penuh (Esc)"
                  >
                    <Minimize2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : null}

            <div
              id={`widget-${el.id}-fullscreen`}
              ref={fullscreenSlotRef}
              className="flex-1 min-h-0 bg-white relative overflow-auto p-4 sm:p-8"
            />
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export const DomOverlay: React.FC = () => {
  const domElements = useStore(state => state.domElements);
  const viewportTransform = useStore(state => state.viewportTransform);
  const isActing = useStore(state => state.isActing);
  const removeDomElement = useStore(state => state.removeDomElement);

  const a11yLabels = useA11yLabels();
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [fullscreenWidgetId, setFullscreenWidgetId] = useState<string | null>(null);
  const [draggingWidget, setDraggingWidget] = useState<DragState | null>(null);
  const [resizingWidget, setResizingWidget] = useState<ResizeState | null>(null);
  const rafIdRef = useRef<number | null>(null);

  // Pointer Events so widgets can be moved/resized by mouse, pen and touch (smartboards)
  const handleTitlebarPointerDown = (el: DomElementState, e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return; // Only drag on left click
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    setDraggingWidget({
      id: el.id,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startElX: el.x,
      startElY: el.y
    });
  };

  const handleResizePointerDown = (el: DomElementState, e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    setResizingWidget({
      id: el.id,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startWidth: el.width,
      startHeight: el.height
    });
  };

  useEffect(() => {
    if (!draggingWidget && !resizingWidget) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (rafIdRef.current) return;
      const { clientX, clientY } = e;

      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const scale = viewportTransform[0] || 1;

        if (draggingWidget) {
          const deltaX = (clientX - draggingWidget.startMouseX) / scale;
          const deltaY = (clientY - draggingWidget.startMouseY) / scale;

          const newX = Math.round(draggingWidget.startElX + deltaX);
          const newY = Math.round(draggingWidget.startElY + deltaY);

          useStore.getState().updateDomElement(draggingWidget.id, { x: newX, y: newY });
          window.dispatchEvent(new CustomEvent('moveCanvasPlaceholder', { detail: { id: draggingWidget.id, x: newX, y: newY } }));
        } else if (resizingWidget) {
          const deltaX = (clientX - resizingWidget.startMouseX) / scale;
          const deltaY = (clientY - resizingWidget.startMouseY) / scale;

          const newW = Math.max(260, Math.round(resizingWidget.startWidth + deltaX));
          const newH = Math.max(180, Math.round(resizingWidget.startHeight + deltaY));

          useStore.getState().updateDomElement(resizingWidget.id, { width: newW, height: newH });
          window.dispatchEvent(new CustomEvent('resizeCanvasPlaceholder', { detail: { id: resizingWidget.id, width: newW, height: newH } }));
        }
      });
    };

    const handlePointerEnd = () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      setDraggingWidget(null);
      setResizingWidget(null);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [draggingWidget, resizingWidget, viewportTransform]);

  // Keyboard shortcut: Escape exits fullscreen mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullscreenWidgetId) {
        setFullscreenWidgetId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenWidgetId]);

  // If the fullscreen widget disappears (deleted remotely / page switch) leave fullscreen
  useEffect(() => {
    if (fullscreenWidgetId && !domElements[fullscreenWidgetId]) setFullscreenWidgetId(null);
  }, [fullscreenWidgetId, domElements]);

  const getWidgetDomId = (elId: string) =>
    fullscreenWidgetId === elId ? `widget-${elId}-fullscreen` : `widget-${elId}`;

  const handleDelete = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (fullscreenWidgetId === id) setFullscreenWidgetId(null);
    removeDomElement(id);
    const event = new CustomEvent('removeCanvasObject', { detail: { id } });
    window.dispatchEvent(event);
  };

  const handlePrint = (el: DomElementState, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    const title = el.config?.title || el.componentType || 'Trido Dokumen';
    const type = el.componentType || '';

    // Specialized print handlers
    if (type.startsWith('QUIZ_')) {
      const ok = exportQuizAsPrintableWorksheet({ title, type, config: normalizeWidgetConfig(el.config) });
      if (ok) toast.success('Membuka lembar ujian siap cetak.');
      else toast.error('Gagal membuka lembar ujian untuk dicetak.');
      return;
    }

    triggerPrintComponent(getWidgetDomId(el.id));
    toast.success('Membuka pratinjau cetak PDF bersih.');
  };

  const handleExportComponentPNG = async (el: DomElementState, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const title = el.config?.title || el.componentType || 'komponen';
    toast.info('Membuat gambar PNG HD...');
    const ok = await exportComponentAsPNG(getWidgetDomId(el.id), title, { pixelRatio: 2 });
    if (ok) {
      toast.success('Gambar PNG berhasil diunduh!');
    } else {
      toast.error('Gagal membuat gambar PNG.');
    }
  };

  const handleCopyComponentImage = async (el: DomElementState, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    toast.info('Menyalin gambar ke clipboard...');
    const ok = await copyComponentAsImage(getWidgetDomId(el.id));
    if (ok) {
      toast.success('Gambar disalin ke clipboard! Siap di-paste ke Canva/WA.');
    } else {
      toast.error('Gagal menyalin gambar.');
    }
  };

  const handleQuickExport = (el: DomElementState, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const type = el.componentType || '';
    const config = normalizeWidgetConfig(el.config);
    const title = config.title || type;
    const domId = getWidgetDomId(el.id);

    if (type === 'MARKDOWN_NOTE' || type === 'DOCUMENT_PAGE') {
      exportDocumentAsHtml(title, config.markdown || config.content || '');
      toast.success('Dokumen HTML berhasil diunduh.');
    } else if (type === 'MARKMAP_MINDMAP') {
      const svg = document.querySelector(`#${domId} svg`);
      if (svg) {
        const svgData = new XMLSerializer().serializeToString(svg);
        downloadFile(svgData, `${slugify(title)}_markmap.svg`, 'image/svg+xml;charset=utf-8');
        toast.success('Vektor SVG Markmap berhasil diunduh.');
      } else {
        exportDocumentAsMarkdown(title, config.markdown || config.content || '');
        toast.success('Markdown berhasil diunduh.');
      }
    } else if (type === 'MERMAID_DIAGRAM') {
      const svg = document.querySelector(`#${domId} svg`);
      if (svg) {
        const svgData = new XMLSerializer().serializeToString(svg);
        downloadFile(svgData, `${slugify(title)}_diagram.svg`, 'image/svg+xml;charset=utf-8');
        toast.success('Vektor SVG diagram berhasil diunduh.');
      } else {
        downloadFile(config.code || '', `${slugify(title)}.mmd`, 'text/plain;charset=utf-8');
        toast.success('Kode Mermaid berhasil diunduh.');
      }
    } else if (type === 'INTERACTIVE_APP') {
      exportInteractiveAppAsHtml({
        title,
        html: config.html || '',
        css: config.css,
        js: config.js
      });
      toast.success('Aplikasi web mandiri (.html) berhasil diunduh.');
    } else if (type.startsWith('QUIZ_')) {
      const ok = exportQuizAsPrintableWorksheet({ title, type, config });
      if (ok) toast.success('Membuka lembar ujian siswa.');
      else toast.error('Gagal membuka lembar ujian untuk dicetak.');
    } else {
      handlePrint(el, e);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
      {/* Widgets are positioned with a per-widget world->screen matrix (see WidgetFrame) */}
      <div className="absolute inset-0">
        {Object.values(domElements).map((el: DomElementState) => (
          <WidgetFrame
            key={el.id}
            el={el}
            isFullscreen={fullscreenWidgetId === el.id}
            isDragging={draggingWidget?.id === el.id}
            isResizing={resizingWidget?.id === el.id}
            isActing={isActing}
            viewportTransform={viewportTransform}
            onTitlebarPointerDown={handleTitlebarPointerDown}
            onResizePointerDown={handleResizePointerDown}
            onEnterFullscreen={setFullscreenWidgetId}
            onExitFullscreen={() => setFullscreenWidgetId(null)}
            onDelete={handleDelete}
            onExportPng={handleExportComponentPNG}
            onCopyImage={handleCopyComponentImage}
            onPrint={handlePrint}
            onQuickExport={handleQuickExport}
            onRequestDelete={setPendingDeleteId}
          />
        ))}
      </div>
      <ConfirmDialog
        isOpen={!!pendingDeleteId}
        title={a11yLabels.widgetDeleteTitle}
        message={a11yLabels.widgetDeleteMessage}
        confirmLabel={a11yLabels.delete}
        cancelLabel={a11yLabels.cancel}
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          const id = pendingDeleteId;
          setPendingDeleteId(null);
          if (id) {
            handleDelete(id);
            announce(a11yLabels.widgetDeleted);
          }
        }}
      />
    </div>
  );
};
