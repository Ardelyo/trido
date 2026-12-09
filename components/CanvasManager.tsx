
import React, { useRef } from 'react';
import { useAgentProcessor } from '../hooks/useAgentProcessor';
import { useCanvasDrop } from '../hooks/useCanvasDrop';
import { useFabricReady } from '../hooks/canvas/useFabricReady';
import { useBoardPageLoader } from '../hooks/canvas/useBoardPageLoader';
import { useCanvasInit } from '../hooks/canvas/useCanvasInit';
import { useCanvasTools } from '../hooks/canvas/useCanvasTools';
import { useSelectionStyleSync } from '../hooks/canvas/useSelectionStyleSync';
import { useStore } from '../store';
import { DomOverlay } from './DomOverlay';
import { AgentCursor } from './AgentCursor';
import { motion, AnimatePresence } from 'motion/react';
import { UploadCloud, FileText, Image as ImageIcon, Sparkles, AlertTriangle, RefreshCw } from 'lucide-react';
import { tween } from '../design/motion';
import type { SceneController } from '../utils/scene';

interface CanvasManagerProps {
  onCanvasReady: (canvas: any) => void;
}

/** Thin shell: all canvas behaviour lives in hooks/canvas/* (fabric setup, page loading, tools, selection styling). */
export const CanvasManager: React.FC<CanvasManagerProps> = ({ onCanvasReady }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<any>(null);
  const sceneRef = useRef<SceneController | null>(null);
  const boardGeneration = useStore(state => state.boardGeneration);
  /** boardGeneration of the board the canvas currently shows (set when a page load completes). */
  const loadedGeneration = useRef(boardGeneration);

  const { fabricState, setFabricState, fabricReady } = useFabricReady();
  useBoardPageLoader({ fabricRef, sceneRef, loadedGeneration, fabricReady });
  useCanvasInit({ canvasRef, containerRef, fabricRef, sceneRef, loadedGeneration, fabricReady, onCanvasReady });
  useAgentProcessor(fabricRef);
  useCanvasTools(fabricRef, fabricReady);
  useSelectionStyleSync(fabricRef);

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
