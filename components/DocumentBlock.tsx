import React, { useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import { toast } from '../utils/toast';
import { triggerPrintComponent, exportDocumentAsHtml, exportDocumentAsMarkdown, exportComponentAsPNG } from '../utils/smartExport';
import { Copy, Printer, Globe, FileText, Check, Image as ImageIcon, AlertTriangle } from 'lucide-react';

interface DocumentBlockProps {
  config?: {
    title?: string;
    markdown?: string;
    content?: string;
    /** Sources the agents cited, numbered like the [n] marks in the text. */
    sources?: Array<{ title: string; url?: string; site?: string }>;
    /** Lesson cards: which moment of the lesson this is, and how long it takes. */
    phase?: 'memahami' | 'mengaplikasi' | 'merefleksi';
    phaseLabel?: string;
    minutes?: number;
    /** A factual card with no source: shown with a "belum diverifikasi" mark. */
    unverified?: boolean;
  };
  /** note = a board card read from across the room (bigger type); document = a full page. */
  variant?: 'note' | 'document';
}

const PHASE_CHIP: Record<string, string> = {
  memahami: 'bg-trido text-white',
  mengaplikasi: 'bg-sun text-ink',
  merefleksi: 'bg-ink text-white',
};

export const DocumentBlock: React.FC<DocumentBlockProps> = ({ config, variant = 'document' }) => {
  const isNote = variant === 'note';
  const containerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const safeConfig = config || {};

  const processedMarkdown = useMemo(() => {
    const raw = safeConfig.markdown || safeConfig.content || '';
    if (!raw) return '';
    // [n] citation marks become links to the numbered sources (rendered as chips below).
    return raw.replace(/\\n/g, '\n').replace(/\[(\d{1,2})\](?!\()/g, '[$1](#src-$1)');
  }, [safeConfig.markdown, safeConfig.content]);
  const sources = Array.isArray(safeConfig.sources) ? safeConfig.sources : [];

  const title = safeConfig.title || 'Ringkasan Materi';

  const handleCopy = () => {
    navigator.clipboard.writeText(processedMarkdown);
    setCopied(true);
    toast.success('Konten berhasil disalin!');
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    if (containerRef.current) {
      triggerPrintComponent(containerRef.current);
    } else {
      window.print();
    }
  };

  const handleDownloadHtml = () => {
    exportDocumentAsHtml(title, processedMarkdown);
    toast.success('Laman HTML berhasil diunduh.');
  };

  const handleDownloadMarkdown = () => {
    exportDocumentAsMarkdown(title, processedMarkdown);
    toast.success('Berkas Markdown (.md) berhasil diunduh.');
  };

  const handleDownloadPNG = async () => {
    if (containerRef.current) {
      toast.info('Membuat gambar PNG HD dokumen...');
      const ok = await exportComponentAsPNG(containerRef.current, title, { pixelRatio: 2 });
      if (ok) toast.success('Gambar PNG dokumen berhasil diunduh!');
    }
  };

  return (
    <div
      ref={containerRef}
      className="flex w-full h-full flex-col bg-white text-ink overflow-hidden font-sans select-text"
    >
      {/* Printable Document Header (Appears only on print) */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-6">
        <div className="text-[10px] font-black uppercase tracking-widest text-trido">TRIDO ACADEMIC DOCUMENT</div>
        <h1 className="text-2xl font-black text-ink uppercase mt-1">{title}</h1>
        <div className="text-xs text-slate-500 mt-1">Tanggal: {new Date().toLocaleDateString('id-ID')}</div>
      </div>

      {/* Content Area */}
      <div className={`flex-1 overflow-y-auto custom-scrollbar ${isNote ? 'px-7 py-6' : 'px-6 md:px-10 py-6'} bg-white print:overflow-visible print:px-0 print:py-0`}>
        <div className="max-w-3xl mx-auto prose prose-slate prose-base leading-relaxed antialiased print:max-w-none">
          {(safeConfig.phaseLabel || safeConfig.unverified) && (
            <div className="not-prose flex flex-wrap items-center gap-2 mb-4">
              {safeConfig.phaseLabel && (
                <span className={`rounded-full px-3.5 py-1 text-base font-bold ${PHASE_CHIP[safeConfig.phase || ''] || 'bg-trido text-white'}`}>
                  {safeConfig.phaseLabel}{safeConfig.minutes ? ` · ${safeConfig.minutes} menit` : ''}
                </span>
              )}
              {safeConfig.unverified && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-base font-semibold text-amber-900">
                  <AlertTriangle size={16} aria-hidden="true" /> Belum diverifikasi · periksa dulu
                </span>
              )}
            </div>
          )}
          <ReactMarkdown
            remarkPlugins={[remarkMath, remarkGfm]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({node, ...props}) => <h1 className="text-3xl font-black tracking-tight text-ink mb-6 border-b-2 border-trido/10 pb-3 font-sans print:border-b print:border-slate-300" {...props} />,
              h2: ({node, ...props}) => <h2 className={`${isNote ? 'text-[22px]' : 'text-xl'} font-black tracking-tight text-ink mt-7 first:mt-0 mb-3 font-sans flex items-center gap-2.5 before:content-[''] before:w-1.5 before:h-[1.1em] before:rounded-full before:bg-trido before:shrink-0`} {...props} />,
              h3: ({node, ...props}) => <h3 className="text-lg font-bold text-trido-deep mt-5 mb-2 font-sans" {...props} />,
              p: ({node, ...props}) => <p className={`mb-3.5 text-slate-700 font-sans ${isNote ? 'text-[19px] leading-[1.6]' : 'text-[16px] leading-7'}`} {...props} />,
              ul: ({node, ...props}) => <ul className="mb-4 pl-0 list-none space-y-2 [&>li]:relative [&>li]:pl-6 [&>li]:before:content-[''] [&>li]:before:absolute [&>li]:before:left-1 [&>li]:before:top-[0.6em] [&>li]:before:w-2 [&>li]:before:h-2 [&>li]:before:rounded-full [&>li]:before:bg-trido" {...props} />,
              ol: ({node, ...props}) => <ol className="mb-4 pl-6 list-decimal marker:text-trido marker:font-black space-y-2" {...props} />,
              li: ({node, ...props}) => <li className={`text-slate-700 font-sans ${isNote ? 'text-[19px] leading-snug' : 'text-[16px] leading-7'}`} {...props} />,
              strong: ({node, ...props}) => <strong className="font-extrabold text-ink bg-[linear-gradient(transparent_62%,rgba(255,204,0,0.45)_62%)] px-0.5" {...props} />,
              blockquote: ({node, ...props}) => (
                <div className="not-prose my-5 rounded-2xl bg-sun/15 border border-sun/50 px-5 py-4">
                  <div className="text-[10.5px] font-black uppercase tracking-widest text-ink/60 mb-1">Ide kunci</div>
                  <div className={`font-sans font-bold text-ink [&_p]:m-0 [&_p]:text-ink [&_p]:font-bold ${isNote ? 'text-[20px] leading-snug [&_p]:text-[20px]' : 'text-[17px] leading-relaxed'}`}>{props.children}</div>
                </div>
              ),
              a: ({node, href, children, ...props}: any) => {
                const cite = typeof href === 'string' ? /^#src-(\d+)$/.exec(href) : null;
                if (cite) {
                  const src = sources[Number(cite[1]) - 1];
                  return src?.url
                    ? <a href={src.url} target="_blank" rel="noopener noreferrer" title={src.title} className="no-underline align-super ml-0.5 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-trido text-white text-[11px] font-black">{cite[1]}</a>
                    : <span className="align-super ml-0.5 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-trido/15 text-trido text-[11px] font-black">{cite[1]}</span>;
                }
                return <a href={href} target="_blank" rel="noopener noreferrer" className="text-trido font-semibold underline" {...props}>{children}</a>;
              },
              table: ({node, ...props}) => (
                <div className="my-6 overflow-hidden rounded-xl border border-slate-200 shadow-sm print:shadow-none">
                  <table className="w-full text-sm text-left font-sans" {...props} />
                </div>
              ),
              thead: ({node, ...props}) => <thead className="bg-slate-50 text-slate-600 border-b border-slate-200" {...props} />,
              th: ({node, ...props}) => <th className="px-4 py-2.5 font-black uppercase tracking-wider text-[10px]" {...props} />,
              td: ({node, ...props}) => <td className="px-4 py-2.5 border-b border-slate-100 last:border-0" {...props} />,
              code: ({node, inline, className, children, ...props}: any) => {
                return inline ? (
                  <code className="bg-trido/5 text-trido px-1.5 py-0.5 rounded font-mono text-xs font-bold" {...props}>{children}</code>
                ) : (
                  <div className="bg-slate-900 rounded-xl overflow-hidden my-6 shadow-md print:bg-slate-100 print:text-ink print:shadow-none">
                     <div className="flex items-center px-4 py-1.5 bg-slate-800/50 border-b border-slate-700 justify-between print:hidden">
                       <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-sans">Kode Sumber</span>
                     </div>
                     <pre className="p-4 overflow-x-auto text-xs text-trido/20 font-mono leading-relaxed print:text-ink"><code {...props}>{children}</code></pre>
                  </div>
                );
              }
            }}
          >
            {processedMarkdown || '*Menunggu konten...*'}
          </ReactMarkdown>
          {sources.length > 0 && (
            <div className="not-prose mt-6 pt-4 border-t border-slate-100">
              <div className="text-[10.5px] font-black uppercase tracking-widest text-slate-400 mb-2">Sumber</div>
              <ol className="space-y-1.5 list-none p-0 m-0">
                {sources.map((src, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] leading-snug p-0 m-0 before:hidden">
                    <span className="w-5 h-5 rounded-full bg-trido text-white text-[10.5px] font-black flex items-center justify-center shrink-0">{i + 1}</span>
                    <span className="min-w-0">
                      {src.url
                        ? <a href={src.url} target="_blank" rel="noopener noreferrer" className="font-bold text-ink hover:text-trido underline decoration-slate-300">{src.title}</a>
                        : <span className="font-bold text-ink">{src.title}</span>}
                      {src.site && <span className="text-slate-400"> · {src.site}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
