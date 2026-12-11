import { getElectron } from './electron';
import { DomElementState, MindmapNodeRecord } from '../types';
import { MindmapLayoutNode } from './mindmapLayout';
import { toPng, toBlob } from 'html-to-image';
import { buildAppDocument } from '../services/appDocument';
import { itemKey, readQuiz, shuffled, type QuizItem } from '../services/quiz';

/**
 * Utility helper to trigger clean file downloads in browser
 */
export function downloadFile(content: string | Blob, filename: string, mimeType: string) {
  let blob: Blob;

  if (content instanceof Blob) {
    blob = content;
  } else if (typeof content === 'string') {
    if (content.startsWith('data:')) {
      // Decode data URL to real binary Blob so photo viewers/OS don't complain about corrupted/unsupported file format
      try {
        const arr = content.split(',');
        const mime = arr[0].match(/:(.*?);/)?.[1] || mimeType;
        const bstr = atob(arr[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
          u8arr[n] = bstr.charCodeAt(n);
        }
        blob = new Blob([u8arr], { type: mime });
      } catch {
        blob = new Blob([content], { type: mimeType });
      }
    } else {
      blob = new Blob([content], { type: mimeType });
    }
  } else {
    blob = new Blob([String(content)], { type: mimeType });
  }

  // Desktop (.exe): native "Save as…" dialog; falls back to the browser download if unavailable
  const electron = getElectron();
  if (electron?.saveFile) {
    const ext = filename.includes('.') ? filename.split('.').pop()! : '';
    blob.arrayBuffer()
      .then(buf => electron.saveFile(buf, filename, ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined))
      .then(res => { if (!res.ok && !res.canceled) browserDownload(blob, filename); })
      .catch(() => browserDownload(blob, filename));
    return;
  }
  browserDownload(blob, filename);
}

function browserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Clean filename slug helper
 */
export function slugify(text: string): string {
  return (text || 'trido_export')
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 50);
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * ── 1. EXPORT CLEAN DOCUMENT AS STANDALONE HTML ─────────────────────────────
 */
export function exportDocumentAsHtml(title: string, markdown: string) {
  const cleanTitle = title || 'Dokumen Materi Trido';
  const escapedTitle = escapeHtml(cleanTitle);
  const safeMarkdownJson = JSON.stringify(markdown || '').replace(/<\/script>/gi, '<\\/script>');
  const htmlContent = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapedTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.8/katex.min.css">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Merriweather:ital,wght@0,300;0,400;0,700;1,300&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
  <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dompurify@3.2.4/dist/purify.min.js"></script>
  <style>
    body { font-family: 'Inter', sans-serif; background-color: #f8fafc; color: #1e293b; }
    .doc-article { font-family: 'Merriweather', serif; }
    .doc-article h1, .doc-article h2, .doc-article h3, .doc-article h4 { font-family: 'Inter', sans-serif; }
    .doc-article code { font-family: 'JetBrains Mono', monospace; }
    @media print {
      body { background: white !important; }
      .no-print { display: none !important; }
      .page-container { box-shadow: none !important; border: none !important; margin: 0 !important; width: 100% !important; max-width: 100% !important; }
    }
  </style>
</head>
<body class="py-10 px-4 md:px-8">
  <div class="max-w-4xl mx-auto bg-white rounded-2xl shadow-sm border border-slate-200/80 p-8 md:p-14 page-container">
    <div class="border-b border-slate-100 pb-6 mb-8 flex items-center justify-between">
      <div>
        <div class="flex items-center gap-2 mb-2">
          <span class="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Trido Academic Document</span>
        </div>
        <h1 class="text-3xl md:text-4xl font-extrabold text-slate-900 font-sans">${escapedTitle}</h1>
      </div>
      <button onclick="window.print()" class="no-print px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-2 cursor-pointer">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
        Cetak / PDF
      </button>
    </div>
    <div id="content" class="doc-article prose prose-slate max-w-none leading-relaxed text-slate-700"></div>
  </div>

  <script>
    const rawMarkdown = ${safeMarkdownJson};
    const parsedHtml = marked.parse(rawMarkdown);
    document.getElementById('content').innerHTML = window.DOMPurify ? window.DOMPurify.sanitize(parsedHtml) : parsedHtml;
  </script>
</body>
</html>`;

  downloadFile(htmlContent, `${slugify(cleanTitle)}.html`, 'text/html;charset=utf-8');
}

/**
 * ── 2. EXPORT CLEAN DOCUMENT AS RAW MARKDOWN ───────────────────────────────
 */
export function exportDocumentAsMarkdown(title: string, markdown: string) {
  const cleanTitle = title || 'Dokumen Materi Trido';
  const header = `# ${cleanTitle}\n*Diekspor dari Trido Whiteboard - ${new Date().toLocaleDateString('id-ID')}*\n\n---\n\n`;
  downloadFile(header + (markdown || ''), `${slugify(cleanTitle)}.md`, 'text/markdown;charset=utf-8');
}

/**
 * ── 3. EXPORT CLEAN DOCUMENT / WIDGET AS PRINTABLE PDF ─────────────────────
 * Uses the CSS print-isolation engine to hide 100% of the website UI and print
 * ONLY the pristine document/quiz onto A4 paper.
 */
export function triggerPrintComponent(target: HTMLElement | string) {
  const el = typeof target === 'string' ? document.getElementById(target) : target;
  if (!el) {
    window.print();
    return;
  }

  document.body.classList.add('printing-isolated');
  el.classList.add('trido-print-target');

  const cleanup = () => {
    document.body.classList.remove('printing-isolated');
    el.classList.remove('trido-print-target');
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 2500);
}

export function printCleanDocument(elementId: string, title?: string) {
  triggerPrintComponent(elementId);
  return true;
}

/**
 * ── 4. EXPORT INTERACTIVE APP / WEBSITE AS STANDALONE ARTIFACT ──────────────
 */
export function exportInteractiveAppAsHtml(config: {
  title?: string;
  html: string;
  css?: string;
  js?: string;
}) {
  const title = config.title || 'Trido Interactive App';
  // The same sandboxed page the board shows: it works offline and cannot reach the network.
  downloadFile(buildAppDocument({ ...config, title }), `${slugify(title)}.html`, 'text/html;charset=utf-8');
}

/**
 * ── 5. EXPORT QUIZ / EXAM AS PRINTABLE WORKSHEET ───────────────────────────
 */
const letter = (i: number) => String.fromCharCode(65 + i);

/** The partners of a matching question, mixed the same way the card mixes them. */
const mixedPartners = (item: Extract<QuizItem, { kind: 'match' }>) =>
  shuffled(item.pairs.map((_, i) => i), itemKey(item)).map((i) => item.pairs[i].right);

function worksheetQuestion(item: QuizItem, n: number): string {
  let body = '';
  if (item.kind === 'choice') {
    body = item.options.map((o, i) => `<div class="option"><span class="mark">${letter(i)}</span>${escapeHtml(o)}</div>`).join('');
  } else if (item.kind === 'match') {
    const left = item.pairs.map((p) => `<div class="option">${escapeHtml(p.left)} <span class="blank">……</span></div>`).join('');
    const right = mixedPartners(item).map((r, i) => `<div class="option"><span class="mark">${letter(i)}</span>${escapeHtml(r)}</div>`).join('');
    body = `<div class="columns"><div>${left}</div><div>${right}</div></div>`;
  } else {
    body = '<div class="answer-space">Tuliskan jawaban di sini</div>';
  }
  return `<section class="question"><h2>Soal ${n}</h2><p>${escapeHtml(item.question)}</p>${body}</section>`;
}

function worksheetKey(item: QuizItem, n: number): string {
  const lines: string[] = [];
  if (item.kind === 'choice') {
    lines.push(item.correct === null ? 'Kunci belum diisi' : `Jawaban: ${letter(item.correct)}. ${escapeHtml(item.options[item.correct])}`);
    if (item.explanation) lines.push(`Pembahasan: ${escapeHtml(item.explanation)}`);
  } else if (item.kind === 'match') {
    const partners = mixedPartners(item);
    lines.push(`Jawaban: ${item.pairs.map((p) => `${escapeHtml(p.left)} = ${letter(partners.indexOf(p.right))}`).join('; ')}`);
    if (item.explanation) lines.push(`Pembahasan: ${escapeHtml(item.explanation)}`);
  } else if (item.sample) {
    lines.push(`Contoh jawaban: ${escapeHtml(item.sample)}`);
  } else {
    lines.push('Dinilai guru');
  }
  return `<li value="${n}">${lines.join('<br>')}</li>`;
}

/**
 * The printable worksheet of a quiz card: every question, then the teacher's key on its own page.
 * Plain styles only, so it prints without the internet.
 *
 * :return: The HTML document, or null when the card has no questions.
 */
export function buildQuizWorksheet(quiz: { title?: string; type?: string; config: any }): string | null {
  const items = readQuiz(quiz.type || '', quiz.config);
  if (!items.length) return null;
  const title = escapeHtml(quiz.title || quiz.config?.title || 'Lembar Soal Latihan Siswa');
  const rubric = quiz.config?.rubric ? `<p><strong>Rubrik penilaian:</strong> ${escapeHtml(String(quiz.config.rubric))}</p>` : '';
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>${title} - Lembar Soal</title>
  <style>
    @page { size: A4; margin: 20mm 15mm; }
    body { font-family: system-ui, sans-serif; color: #0a1a3a; max-width: 180mm; margin: 0 auto; line-height: 1.5; font-size: 12pt; }
    h1 { font-size: 18pt; margin: 0 0 8pt; }
    h2 { font-size: 11pt; margin: 0 0 4pt; color: #1550aa; }
    .identity { display: grid; grid-template-columns: 1fr 1fr; gap: 6pt 24pt; border-block: 1.5pt solid #0a1a3a; padding: 8pt 0; font-size: 10pt; }
    .question { margin-top: 18pt; break-inside: avoid; }
    .option { display: flex; gap: 8pt; align-items: center; padding: 4pt 0; }
    .mark { display: inline-grid; place-items: center; width: 16pt; height: 16pt; border: 1pt solid #0a1a3a; border-radius: 50%; font-size: 9pt; flex: none; }
    .columns { display: grid; grid-template-columns: 1fr 1fr; gap: 24pt; }
    .blank { margin-left: auto; }
    .answer-space { height: 100pt; border: 1pt dashed #8b94a7; border-radius: 6pt; padding: 8pt; color: #8b94a7; font-size: 10pt; }
    .key { break-before: page; }
    .key li { margin-bottom: 8pt; }
  </style>
</head>
<body>
  <h1>${title}</h1>
  <div class="identity">
    <div>Nama: ______________________</div>
    <div>Kelas / No.: ______________________</div>
    <div>Mata pelajaran: ______________________</div>
    <div>Tanggal: ______________________</div>
  </div>
  ${items.map((item, i) => worksheetQuestion(item, i + 1)).join('\n  ')}
  <div class="key">
    <h1>Kunci jawaban (untuk guru)</h1>
    <ol>${items.map((item, i) => worksheetKey(item, i + 1)).join('')}</ol>
    ${rubric}
  </div>
</body>
</html>`;
}

export function exportQuizAsPrintableWorksheet(quiz: { title?: string; type?: string; config: any }) {
  const html = buildQuizWorksheet(quiz);
  return html ? printHtmlInHiddenFrame(html) : false;
}

/**
 * Print an HTML document through a hidden iframe. `window.open` is denied inside Electron, so the
 * worksheet is rendered into an off-screen iframe and printed via its contentWindow instead.
 * Returns true when printing was started, false when it could not be (callers must check this
 * before showing a success toast).
 */
export function printHtmlInHiddenFrame(html: string, settleMs = 800): boolean {
  if (typeof document === 'undefined' || !document.body) return false;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  let done = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (done) return;
    done = true;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    try { iframe.contentWindow?.removeEventListener('afterprint', cleanup); } catch { /* ignore */ }
    iframe.remove();
  };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win || done) return;
    // Give CDN styles a moment to load before the print preview is rendered
    setTimeout(() => {
      if (done) return;
      try {
        win.addEventListener('afterprint', cleanup);
        win.focus();
        win.print();
      } catch (err) {
        console.error('Worksheet print failed:', err);
        cleanup();
        return;
      }
      // Safety net if afterprint never fires (some embedders)
      fallbackTimer = setTimeout(cleanup, 120_000);
    }, settleMs);
  };

  try {
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  } catch (err) {
    console.error('Could not create print frame:', err);
    cleanup();
    return false;
  }
  return true;
}

/**
 * ── 6. EXPORT MINDMAP AS STRUCTURED OUTLINE MARKDOWN ───────────────────────
 */
export function exportMindmapAsMarkdown(nodes: (MindmapLayoutNode | MindmapNodeRecord)[]): void {
  if (!nodes || nodes.length === 0) return;

  const root = nodes.find(n => !n.parentNodeText) || nodes[0];
  let output = `# ${root.text}\n\n`;

  const childMap = new Map<string, MindmapLayoutNode[]>();
  nodes.forEach(n => {
    if (n.parentNodeText) {
      const p = n.parentNodeText.toLowerCase();
      if (!childMap.has(p)) childMap.set(p, []);
      childMap.get(p)!.push(n);
    }
  });

  // Recurse by node identity so a child sharing its ancestor's text can't loop forever
  const visited = new Set<unknown>([root]);
  function appendBranch(nodeText: string, depth: number) {
    const children = childMap.get(nodeText.toLowerCase()) || [];
    children.forEach(c => {
      if (visited.has(c)) return;
      visited.add(c);
      const indent = '  '.repeat(depth);
      output += `${indent}- **${c.text}**\n`;
      appendBranch(c.text, depth + 1);
    });
  }

  appendBranch(root.text, 0);

  downloadFile(output, `${slugify(root.text)}_mindmap.md`, 'text/markdown;charset=utf-8');
}

/**
 * ── 7. DETECT ALL DISTINCT OBJECTS ON BOARD ────────────────────────────────
 */
export interface BoardObjectAnalysis {
  documents: { id: string; title: string; markdown: string; elementNodeId: string }[];
  apps: { id: string; title: string; html: string; css?: string; js?: string }[];
  quizzes: { id: string; title: string; type: string; config: any; elementNodeId: string }[];
  mindmap: { hasNodes: boolean; rootText: string; count: number };
  fabricObjectCount: number;
  totalItems: number;
}

export function detectBoardObjects(
  canvas: any,
  domElements: Record<string, DomElementState>,
  mindmapNodes: (MindmapLayoutNode | MindmapNodeRecord)[]
): BoardObjectAnalysis {
  const documents: BoardObjectAnalysis['documents'] = [];
  const apps: BoardObjectAnalysis['apps'] = [];
  const quizzes: BoardObjectAnalysis['quizzes'] = [];

  Object.entries(domElements || {}).forEach(([id, el]) => {
    const type = el.componentType || '';
    const config = el.config || {};

    if (type === 'MARKDOWN_NOTE' || type === 'DOCUMENT_PAGE' || type === 'MARKMAP_MINDMAP' || config.markdown || config.content) {
      documents.push({
        id,
        title: config.title || (type === 'MARKMAP_MINDMAP' ? 'Peta Konsep Markmap' : 'Dokumen Materi'),
        markdown: config.markdown || config.content || '',
        elementNodeId: `widget-${id}`
      });
    } else if (type === 'INTERACTIVE_APP' || type === 'MERMAID_DIAGRAM' || config.html) {
      apps.push({
        id,
        title: config.title || (type === 'MERMAID_DIAGRAM' ? 'Diagram Mermaid' : 'Aplikasi Web Interaktif'),
        html: config.html || '',
        css: config.css,
        js: config.js
      });
    } else if (type.startsWith('QUIZ_') || config.options || config.question) {
      quizzes.push({
        id,
        title: config.title || 'Lembar Kuis & Evaluasi',
        type,
        config,
        elementNodeId: `widget-${id}`
      });
    }
  });

  const mindmapCount = (mindmapNodes || []).length;
  const rootNode = (mindmapNodes || []).find(n => !n.parentNodeText) || mindmapNodes?.[0];

  const fabricObjectCount = canvas ? (canvas.getObjects().filter((o: any) => !o.id?.startsWith('__guide')).length) : 0;

  return {
    documents,
    apps,
    quizzes,
    mindmap: {
      hasNodes: mindmapCount > 0,
      rootText: rootNode?.text || 'Peta Konsep',
      count: mindmapCount
    },
    fabricObjectCount,
    totalItems: documents.length + apps.length + quizzes.length + (mindmapCount > 0 ? 1 : 0) + fabricObjectCount
  };
}

/**
 * ── 8. SMART BOUNDING BOX CROP FOR CANVAS EXPORT ────────────────────────────
 * Computes tight bounding box of real objects on the board instead of blank viewport
 */
export function getBoardContentBoundingBox(
  canvas: any,
  domElements: Record<string, DomElementState>
): { left: number; top: number; width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasItems = false;

  // 1. Check Fabric canvas objects
  if (canvas) {
    const objs = canvas.getObjects().filter((o: any) => !o.id?.startsWith('__guide') && o.visible !== false);
    objs.forEach((o: any) => {
      const bound = o.getBoundingRect(true, true);
      if (bound.width > 0 && bound.height > 0) {
        hasItems = true;
        minX = Math.min(minX, bound.left);
        minY = Math.min(minY, bound.top);
        maxX = Math.max(maxX, bound.left + bound.width);
        maxY = Math.max(maxY, bound.top + bound.height);
      }
    });
  }

  // 2. Check DOM overlay elements
  Object.values(domElements || {}).forEach(el => {
    hasItems = true;
    const halfW = (el.width || 400) / 2;
    const halfH = (el.height || 300) / 2;
    minX = Math.min(minX, el.x - halfW);
    minY = Math.min(minY, el.y - halfH);
    maxX = Math.max(maxX, el.x + halfW);
    maxY = Math.max(maxY, el.y + halfH);
  });

  if (!hasItems || minX === Infinity) {
    // Fallback to center viewport
    const w = canvas?.width || 1200;
    const h = canvas?.height || 800;
    return { left: 0, top: 0, width: w, height: h };
  }

  // Add 50px clean padding
  const padding = 50;
  // No clamping to >= 0: content at negative world coordinates must stay inside the crop.
  // Minimum size is applied around the content centre so "fit to screen" stays centred.
  const width = Math.max(400, (maxX - minX) + padding * 2);
  const height = Math.max(300, (maxY - minY) + padding * 2);
  const left = (minX + maxX) / 2 - width / 2;
  const top = (minY + maxY) / 2 - height / 2;

  return { left, top, width, height };
}

/**
 * ── 9. EXPORT SMART CROPPED CANVAS (PNG) WITH SOLID BACKGROUND PLATE ────────
 * Solves the black background issue in Windows/mobile photo viewers by inserting
 * a solid white or dark plate behind the transparent alpha layer.
 */
export async function exportSafeCompositePNG(
  canvas: any,
  domElements: Record<string, DomElementState>,
  options: {
    backgroundColor?: string;
    multiplier?: number;
  } = {}
): Promise<string> {
  const bg = options.backgroundColor || '#ffffff';
  const multiplier = options.multiplier || 2;
  const stage = typeof document !== 'undefined' ? document.getElementById('smartboard-stage-container') : null;

  // 1. Try high-fidelity DOM+Canvas stage capture via html-to-image so all widgets are included
  if (stage) {
    try {
      const dataUrl = await toPng(stage, {
        skipFonts: true,
        backgroundColor: bg === 'transparent' ? undefined : bg,
        pixelRatio: multiplier,
        cacheBust: true,
        filter: (node: any) => {
          if (node.classList && (node.classList.contains('agent-cursor') || node.classList.contains('exclude-export'))) {
            return false;
          }
          return true;
        }
      });
      if (dataUrl && dataUrl.length > 500) {
        return dataUrl;
      }
    } catch (err) {
      console.warn('html-to-image stage capture fallback to canvas composition:', err);
    }
  }

  // 2. Fallback: Fabric canvas + offscreen compositing
  if (!canvas) throw new Error('Canvas not found');

  canvas.discardActiveObject();
  canvas.requestRenderAll();

  const bounds = getBoardContentBoundingBox(canvas, domElements);

  const canvasDataUrl = canvas.toDataURL({
    format: 'png',
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    multiplier
  });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.round(bounds.width * multiplier);
  offscreen.height = Math.round(bounds.height * multiplier);
  const ctx = offscreen.getContext('2d');
  if (!ctx) return canvasDataUrl;

  if (bg !== 'transparent') {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);
  }

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0);
      resolve();
    };
    img.onerror = reject;
    img.src = canvasDataUrl;
  });

  return offscreen.toDataURL('image/png');
}

export async function exportSmartCroppedCanvasPNG(
  canvas: any,
  domElements: Record<string, DomElementState>,
  multiplier = 2
): Promise<string> {
  return exportSafeCompositePNG(canvas, domElements, { backgroundColor: '#ffffff', multiplier });
}

/**
 * ── 10. COPY IMAGE DIRECTLY TO CLIPBOARD (Zero-File Workflow) ──────────────
 */
export async function copyImageToClipboard(dataURL: string): Promise<boolean> {
  try {
    const res = await fetch(dataURL);
    const blob = await res.blob();
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
    return true;
  } catch (err) {
    console.error('Failed to copy image to clipboard:', err);
    return false;
  }
}

/**
 * ── 11. EXPORT MINDMAP TO MERMAID DECLARATIVE SYNTAX ────────────────────────
 */
export function exportMindmapToMermaid(nodes: (MindmapLayoutNode | MindmapNodeRecord)[]): string {
  if (!nodes || nodes.length === 0) return '';
  const root = nodes.find(n => !n.parentNodeText) || nodes[0];
  let mmd = `mindmap\n  root(("${root.text.replace(/[()"]/g, '')}"))\n`;

  const childMap = new Map<string, any[]>();
  nodes.forEach(n => {
    if (n.parentNodeText) {
      const p = n.parentNodeText.toLowerCase().trim();
      if (!childMap.has(p)) childMap.set(p, []);
      childMap.get(p)!.push(n);
    }
  });

  const visited = new Set<unknown>([root]);
  function appendChildren(parentText: string, depth: number) {
    const children = childMap.get(parentText.toLowerCase().trim()) || [];
    children.forEach(c => {
      if (visited.has(c)) return;
      visited.add(c);
      const indent = '    '.repeat(depth);
      const cleanLabel = c.text.replace(/["()]/g, '');
      mmd += `${indent}${cleanLabel}\n`;
      appendChildren(c.text, depth + 1);
    });
  }

  appendChildren(root.text, 1);
  return mmd;
}

/**
 * ── 12. EXPORT MINDMAP TO CANVA-COMPATIBLE LAYERED VECTOR SVG ──────────────
 */
export function exportMindmapToCanvaSVG(
  nodes: (MindmapLayoutNode | MindmapNodeRecord)[],
  bgColor = '#ffffff'
): string {
  if (!nodes || nodes.length === 0) return '';

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  nodes.forEach(n => {
    const nx = n.x || 0;
    const ny = n.y || 0;
    minX = Math.min(minX, nx - 140);
    minY = Math.min(minY, ny - 60);
    maxX = Math.max(maxX, nx + 140);
    maxY = Math.max(maxY, ny + 60);
  });

  const width = Math.max(800, (maxX - minX) + 120);
  const height = Math.max(600, (maxY - minY) + 120);
  const offsetX = minX - 60;
  const offsetY = minY - 60;

  let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <!-- Canva Compatible Solid Background Plate -->
  <rect width="100%" height="100%" fill="${bgColor}" />
  <g id="connections" stroke="#1550aa" stroke-width="2.5" fill="none" stroke-linecap="round">
`;

  nodes.forEach(n => {
    if (n.parentNodeText) {
      const parent = nodes.find(p => p.text.toLowerCase() === n.parentNodeText?.toLowerCase());
      if (parent) {
        const x1 = (parent.x || 0) - offsetX;
        const y1 = (parent.y || 0) - offsetY;
        const x2 = (n.x || 0) - offsetX;
        const y2 = (n.y || 0) - offsetY;
        svg += `    <path d="M ${x1} ${y1} Q ${(x1 + x2) / 2} ${y1} ${x2} ${y2}" />\n`;
      }
    }
  });

  svg += `  </g>\n  <g id="mindmap-nodes">\n`;

  nodes.forEach((n, idx) => {
    const nx = (n.x || 0) - offsetX;
    const ny = (n.y || 0) - offsetY;
    const isRoot = !n.parentNodeText;
    const rectW = isRoot ? 220 : (n.style === 'SUBTOPIC' ? 180 : 160);
    const rectH = isRoot ? 60 : 44;
    const fill = isRoot ? '#1550aa' : (n.style === 'SUBTOPIC' ? '#f0fdf4' : '#ffffff');
    const stroke = isRoot ? '#0d3a80' : (n.style === 'SUBTOPIC' ? '#10b981' : '#cbd5e1');
    const textColor = isRoot ? '#ffffff' : (n.style === 'SUBTOPIC' ? '#065f46' : '#1e293b');

    svg += `    <g id="node-${idx}" class="canva-layer" transform="translate(${nx - rectW / 2}, ${ny - rectH / 2})">
      <rect width="${rectW}" height="${rectH}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />
      <text x="${rectW / 2}" y="${rectH / 2 + 5}" fill="${textColor}" font-family="Inter, sans-serif" font-size="${isRoot ? 14 : 12}" font-weight="${isRoot ? 700 : 600}" text-anchor="middle">${n.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>
    </g>\n`;
  });

  svg += `  </g>\n</svg>`;
  return svg;
}

/**
 * ── 13. EXPORT QUIZZES TO GIFT FORMAT (Moodle & Canvas LMS) ────────────────
 */
/** GIFT reads these as syntax, so text that holds them is escaped. */
const giftText = (s: string) => s.replace(/([~=#{}:\\])/g, '\\$1').replace(/\s*\n\s*/g, ' ');

function giftQuestion(item: QuizItem, title: string): string {
  const head = `::${giftText(title)}:: ${giftText(item.question)}`;
  if (item.kind === 'open') return `${head} {}`;
  const feedback = item.explanation ? `####${giftText(item.explanation)}` : '';
  if (item.kind === 'match') {
    const pairs = item.pairs.map((p) => `  =${giftText(p.left)} -> ${giftText(p.right)}`).join('\n');
    return `${head} {\n${pairs}\n${feedback ? `  ${feedback}\n` : ''}}`;
  }
  // Without a key Moodle cannot grade it: export it as an open question, never with a made-up answer.
  if (item.correct === null) return `${head} (${item.options.map(giftText).join(' / ')}) {}`;
  if (item.options.join() === 'Benar,Salah') return `${head} {${item.correct === 0 ? 'TRUE' : 'FALSE'}${feedback}}`;
  const answers = item.options.map((o, i) => `  ${i === item.correct ? '=' : '~'}${giftText(o)}${item.why[i] ? `#${giftText(item.why[i])}` : ''}`);
  return `${head} {\n${answers.join('\n')}\n${feedback ? `  ${feedback}\n` : ''}}`;
}

const questionsOf = (quizzes: any[]) =>
  quizzes.flatMap((q) => {
    const items = readQuiz(q.type || q.componentType || '', q.config);
    const name = q.title || q.config?.title || 'Soal';
    return items.map((item, i) => ({ item, title: items.length > 1 ? `${name} ${i + 1}` : name }));
  });

export function exportQuizToGIFT(quizzes: any[]): string {
  const head = `// Kuis Pembelajaran Trido AI\n// Diekspor pada: ${new Date().toLocaleString('id-ID')}\n\n`;
  return head + questionsOf(quizzes).map(({ item, title }) => `${giftQuestion(item, title)}\n\n`).join('');
}

/**
 * ── 14. EXPORT QUIZZES TO QUIZIZZ / KAHOOT CSV ────────────────────────────
 *
 * Choice questions only: the format has no matching or essay. A question without a key gets an
 * empty "Correct Answer", for the teacher to fill in.
 */
export function exportQuizToQuizizzCSV(quizzes: any[]): string {
  const choices = questionsOf(quizzes).flatMap(({ item }) => (item.kind === 'choice' ? [item] : []));
  const columns = Math.max(4, ...choices.map((c) => c.options.length));
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const header = ['Question', ...Array.from({ length: columns }, (_, i) => `Option ${i + 1}`), 'Correct Answer', 'Time in seconds'];
  const rows = choices.map((c) => [
    cell(c.question),
    ...Array.from({ length: columns }, (_, i) => cell(c.options[i] || '')),
    c.correct === null ? '' : String(c.correct + 1),
    '30',
  ]);
  return [header, ...rows].map((r) => r.join(',')).join('\n') + '\n';
}

/**
 * ── 15. EXPORT ANY DOM COMPONENT DIRECTLY AS HIGH-PRECISION PNG ─────────────
 */
export async function exportComponentAsPNG(
  target: string | HTMLElement,
  title: string,
  options: { pixelRatio?: number; backgroundColor?: string } = {}
): Promise<boolean> {
  const node = typeof target === 'string' ? document.getElementById(target) : target;
  if (!node) return false;

  const bg = options.backgroundColor || '#ffffff';
  const pixelRatio = options.pixelRatio || 2;

  try {
    const dataUrl = await toPng(node, {
      pixelRatio,
      backgroundColor: bg,
      filter: (child: HTMLElement) => !child.classList?.contains('no-print')
    });

    downloadFile(dataUrl, `${slugify(title)}_${pixelRatio}x.png`, 'image/png');
    return true;
  } catch (err) {
    console.error('Failed to export component as PNG:', err);
    return false;
  }
}

/**
 * ── 16. COPY COMPONENT DIRECTLY AS IMAGE TO CLIPBOARD ──────────────────────
 */
export async function copyComponentAsImage(target: string | HTMLElement): Promise<boolean> {
  const node = typeof target === 'string' ? document.getElementById(target) : target;
  if (!node) return false;

  try {
    const blob = await toBlob(node, {
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      filter: (child: HTMLElement) => !child.classList?.contains('no-print')
    });
    if (!blob) return false;

    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
    return true;
  } catch (err) {
    console.error('Failed to copy component image:', err);
    return false;
  }
}
