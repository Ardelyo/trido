import React, { useEffect, useRef, useState } from 'react';
import { Transformer } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import { Maximize2, Copy, Download, RefreshCw, ZoomIn, ZoomOut, Check } from 'lucide-react';
import { toast } from '../utils/toast';
import { downloadFile, slugify } from '../utils/smartExport';
import { sanitizeHtmlFragment } from '../utils/sanitizeHtml';

interface MarkmapToolProps {
  config: {
    markdown?: string;
    title?: string;
    content?: string;
  };
}

const DEFAULT_MARKDOWN = `# Sistem Tata Surya
## Matahari (Bintang Pusat)
- Sumber Energi Utama
- Gravitasi Pengikat
## Planet Dalam (Terestrial)
- Merkurius
  - Planet Terdekat
  - Suhu Ekstrem
- Venus
  - Atmosfer Tebal CO2
  - Terpanas
- Bumi
  - Air Cair & Kehidupan
  - Satelit: Bulan
- Mars
  - Planet Merah
  - Olympus Mons
## Planet Luar (Raksasa Gas & Es)
- Jupiter (Terbesar)
- Saturnus (Cincin Es)
- Uranus (Rotasi Miring)
- Neptunus (Paling Jauh)`;

const transformer = new Transformer();

interface MarkmapNode { content?: string; children?: MarkmapNode[]; [key: string]: unknown }

/**
 * markmap-lib renders markdown with `html: true` and markmap-view writes `content` through innerHTML,
 * so AI/imported markdown like `- <img src=x onerror=...>` would execute. Sanitise every node.
 */
function sanitizeTree(node: MarkmapNode, depth = 0): MarkmapNode {
  node.content = sanitizeHtmlFragment(node.content);
  if (Array.isArray(node.children) && depth < 64) node.children.forEach(c => sanitizeTree(c, depth + 1));
  return node;
}

export const MarkmapTool: React.FC<MarkmapToolProps> = ({ config }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const markmapRef = useRef<Markmap | null>(null);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const rawMarkdown = config.markdown || config.content || DEFAULT_MARKDOWN;
  const title = config.title || 'Peta Konsep Markmap';

  useEffect(() => {
    if (!svgRef.current) return;

    try {
      const { root: rawRoot } = transformer.transform(rawMarkdown);
      const root = sanitizeTree(rawRoot as unknown as MarkmapNode) as unknown as typeof rawRoot;

      if (!markmapRef.current) {
        // Initial creation
        const mm = Markmap.create(svgRef.current, {
          autoFit: true,
          duration: 350,
          color: (node: any) => {
            const colors = ['#1550aa', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777'];
            const depth = node.depth || 0;
            return colors[depth % colors.length];
          }
        }, root);
        markmapRef.current = mm;
      } else {
        // Update data
        markmapRef.current.setData(root);
        markmapRef.current.fit();
      }
    } catch (err) {
      console.error('Failed to render markmap:', err);
    }
  }, [rawMarkdown]);

  // Release d3 listeners/DOM when the widget unmounts
  useEffect(() => {
    return () => {
      try { markmapRef.current?.destroy(); } catch { /* already gone */ }
      markmapRef.current = null;
    };
  }, []);

  // Handle auto-fit on container resize
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver(() => {
      markmapRef.current?.fit();
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  const handleFit = () => {
    markmapRef.current?.fit();
  };

  const handleCopyMarkdown = () => {
    navigator.clipboard.writeText(rawMarkdown);
    setCopied(true);
    toast.success('Markdown disalin ke clipboard.');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const svgData = new XMLSerializer().serializeToString(svgRef.current);
    downloadFile(svgData, `${slugify(title)}_markmap.svg`, 'image/svg+xml;charset=utf-8');
    toast.success('Bagan SVG Markmap berhasil diunduh.');
  };

  return (
    <div ref={containerRef} className="flex flex-col w-full h-full bg-[#f8fafc] text-ink overflow-hidden font-sans select-none">
      {/* Top Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 bg-white border-b border-slate-200/90 text-xs shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-trido animate-pulse" />
          <span className="font-bold text-slate-700 text-[11px] uppercase tracking-wider line-clamp-1">
            {title}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-trido/5 text-trido font-bold hidden sm:inline">
            D3 Mindmap
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleFit}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition"
            title="Paskan ke Layar (Fit)"
          >
            <Maximize2 size={13} />
          </button>
          <button
            onClick={handleCopyMarkdown}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition"
            title="Salin Markdown"
          >
            {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
          </button>
          <button
            onClick={handleExportSvg}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition"
            title="Unduh Vektor SVG"
          >
            <Download size={13} />
          </button>
        </div>
      </div>

      {/* SVG Canvas Body */}
      <div className="flex-1 w-full h-full relative overflow-hidden bg-radial from-white via-slate-50/50 to-slate-100/30">
        <svg
          ref={svgRef}
          className="w-full h-full block cursor-grab active:cursor-grabbing"
          style={{ width: '100%', height: '100%' }}
        />
        <div className="absolute bottom-2 right-2 text-[9px] text-slate-400 font-medium pointer-events-none bg-white/70 px-2 py-0.5 rounded backdrop-blur">
          Klik titik ranting untuk buka/tutup cabang
        </div>
      </div>
    </div>
  );
};
