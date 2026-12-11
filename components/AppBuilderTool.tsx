/**
 * An interactive app (a simulation the AI wrote) on a board card.
 *
 * The card is for a class: the app, "Ulangi", and a way for the teacher to read the code. The code
 * runs in the sandbox built by services/appDocument.ts; when it throws, the card says so instead of
 * sitting there dead.
 *
 * An app with an endless loop freezes the whole page, and would again each time the board is opened,
 * with no chance to delete it. So the card notes that it is starting an app and clears the note when
 * the app reports in; a note left behind means last time never came back, and the card waits.
 */
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Code2, Play, RotateCcw, TriangleAlert } from 'lucide-react';
import { APP_ERROR_MESSAGE, APP_READY_MESSAGE, buildAppDocument } from '../services/appDocument';
import { useStore } from '../store';
import { Button } from './ui/Button';

interface AppBuilderToolProps {
  config: {
    html?: string;
    css?: string;
    js?: string;
    title?: string;
  };
}

/** Where the note for one app is kept: by its code, so a repaired app starts afresh. */
function startingKey(doc: string): string {
  let h = 2166136261;
  for (let i = 0; i < doc.length; i++) h = Math.imul(h ^ doc.charCodeAt(i), 16777619);
  return `trido-app-starting:${(h >>> 0).toString(36)}`;
}

/** Storage can be full or switched off; the app should run all the same. */
const note = {
  has: (key: string) => { try { return localStorage.getItem(key) !== null; } catch { return false; } },
  set: (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* run without the guard */ } },
  clear: (key: string) => { try { localStorage.removeItem(key); } catch { /* nothing to clear */ } },
};

export const AppBuilderTool: React.FC<AppBuilderToolProps> = ({ config }) => {
  const [run, setRun] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const title = config.title || 'Aplikasi Interaktif';
  const doc = useMemo(
    () => buildAppDocument({ title, html: config.html, css: config.css, js: config.js }),
    [title, config.html, config.css, config.js],
  );

  const key = useMemo(() => startingKey(doc), [doc]);
  // Read while rendering, before any card on this board has written its own note.
  const [held, setHeld] = useState(() => note.has(key));

  // A layout effect, so the card is listening before the app has had a chance to run.
  useLayoutEffect(() => {
    setError('');
    if (held) return;
    note.set(key);
    const hear = (e: MessageEvent) => {
      const outer = frame.current?.contentWindow;
      const from = e.source as Window | null;
      // The app is the frame inside our frame; nothing else may speak for it.
      if (!outer || !from || (from !== outer && from.parent !== outer)) return;
      if (e.data?.type === APP_ERROR_MESSAGE) setError(String(e.data.message || 'Error').slice(0, 300));
      if (e.data?.type === APP_READY_MESSAGE) note.clear(key);
    };
    window.addEventListener('message', hear);
    return () => {
      window.removeEventListener('message', hear);
      note.clear(key); // A page that is frozen never gets this far.
    };
  }, [key, run, held]);

  const askForFix = () => {
    const store = useStore.getState();
    store.setChatInputText(`Buat ulang aplikasi "${title}" supaya berjalan dengan benar. Versi sebelumnya error: ${error}`);
    if (!store.isAiDrawerOpen) store.toggleAiDrawer();
  };

  const files = [
    ['HTML', config.html],
    ['CSS', config.css],
    ['JavaScript', config.js],
  ].filter(([, source]) => source);

  return (
    <div className="flex h-full flex-col bg-white font-sans">
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
          <TriangleAlert size={18} className="shrink-0" />
          <p className="min-w-0 flex-1">
            <strong>Aplikasi ini bermasalah.</strong> Sebagian tombolnya mungkin tidak merespons.
          </p>
          <Button onClick={askForFix}>Minta Trido memperbaiki</Button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {held ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="max-w-sm text-sm text-ink">
              <strong>Aplikasi ini terakhir tidak selesai dimuat</strong> dan mungkin membuat papan macet, jadi tidak dijalankan otomatis.
            </p>
            <Button icon={<Play size={16} />} onClick={() => setHeld(false)}>Jalankan</Button>
          </div>
        ) : (
          <iframe key={run} ref={frame} title={title} srcDoc={doc} sandbox="allow-scripts allow-forms" className="h-full w-full border-0" />
        )}
        {showCode && (
          <div className="absolute inset-0 space-y-4 overflow-auto bg-white p-4 select-text">
            {files.map(([name, source]) => (
              <section key={name}>
                <h4 className="mb-1 text-sm font-bold text-ink">{name}</h4>
                <pre className="whitespace-pre-wrap rounded-control bg-ink/5 p-3 font-mono text-xs text-ink">
                  <code>{source}</code>
                </pre>
              </section>
            ))}
          </div>
        )}
      </div>

      <div className="no-print flex shrink-0 justify-end gap-2 border-t border-ink/10 p-2">
        <Button variant="ghost" icon={<Code2 size={16} />} pressed={showCode} onClick={() => setShowCode((v) => !v)}>
          {showCode ? 'Tutup kode' : 'Lihat kode'}
        </Button>
        <Button icon={<RotateCcw size={16} />} onClick={() => setRun((n) => n + 1)}>
          Ulangi
        </Button>
      </div>
    </div>
  );
};
