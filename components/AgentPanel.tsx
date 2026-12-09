import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

/**
 * The open agentic web assistant: Trido's agent network running in the teacher's browser
 * on their own AI key. The runtime (public/runtime, booted by public/site.js) fills the
 * data-ns-slot elements. The panel stays mounted while hidden so the chat survives
 * closing it; site.js loads once per page.
 */
let siteScriptLoaded = false;

function loadSiteScript(): void {
  if (siteScriptLoaded) return;
  siteScriptLoaded = true;
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/site.js';
  script.onerror = () => {
    const status = document.querySelector('#assistant-status');
    if (status) status.textContent = 'Agen tidak bisa dimuat. Papan tetap bisa dipakai seperti biasa.';
  };
  document.head.appendChild(script);
}

interface AgentPanelProps {
  open: boolean;
  onClose: () => void;
}

export const AgentPanel: React.FC<AgentPanelProps> = ({ open, onClose }) => {
  const started = useRef(false);

  useEffect(() => {
    // Boot on first open: no runtime, no network files fetched until the teacher wants it.
    if (open && !started.current) {
      started.current = true;
      loadSiteScript();
    }
  }, [open]);

  return (
    <aside
      id="assistant"
      aria-labelledby="assistant-heading"
      aria-hidden={!open}
      className={`agent-panel ${open ? 'is-open' : ''}`}
    >
      <header className="agent-panel__head">
        <div className="agent-panel__mark" aria-hidden="true">
          <span>T</span>
        </div>
        <div className="agent-panel__titles">
          <h2 id="assistant-heading" className="agent-panel__title">Agen Kelas</h2>
          <p className="agent-panel__kicker">Open Agentic Web · berjalan di browser Anda</p>
        </div>
        <button type="button" className="agent-panel__close" onClick={onClose} aria-label="Tutup agen">
          <X size={18} strokeWidth={2.5} />
        </button>
      </header>

      <p className="agent-panel__note">
        Pesan dan isi papan dikirim ke penyedia AI pilihan Anda, dengan kunci Anda sendiri. Tindakan yang tidak bisa
        dibatalkan selalu minta persetujuan dulu.
      </p>
      <p id="assistant-status" role="status" className="agent-panel__status">
        Menghubungkan agen…
      </p>

      <div id="agent-app" className="agent-panel__app">
        <div data-ns-slot="header" />
        <div className="assistant-panels">
          <div data-ns-slot="chat" />
          <details className="agent-panel__graph">
            <summary>Jaringan agen</summary>
            <div data-ns-slot="agents" />
          </details>
        </div>
        <div data-ns-slot="settings" />
      </div>
    </aside>
  );
};

export default AgentPanel;
