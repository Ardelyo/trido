import React, { useCallback, useEffect } from 'react';
import { ChevronRight, Ear } from 'lucide-react';
import { useStore } from '../store';
import { useAmbientListener } from '../hooks/useAmbientListener';
import { upcomingStep } from '../services/boardCommands';
import { useTeaching } from '../services/teaching';
import { useScreens } from '../services/screens';
import { announce, cancelSend, nextLessonStep, useVoice } from '../services/voice';
import { Button } from './ui/Button';

const MIC_KEY = 'trido_hands_free';

const hasSpeechRecognition = () =>
  typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

/**
 * The one "Hey Trido" listener of the app, and what it shows: that the microphone is on, the
 * words it hears, what Trido did, and the next lesson step. Mounted once, so every "Dengar"
 * button switches the same microphone.
 */
export const VoiceHost: React.FC<{ planning?: boolean }> = ({ planning }) => {
  const { isAmbientActive, interimCaption, toggleAmbient, isTalking, startTalk, endTalk, cancelTalk } = useAmbientListener();
  const say = useVoice((s) => s.say);
  const pending = useVoice((s) => s.pending);
  const screen = useScreens((s) => s.screen);
  // Re-read the lesson hint whenever the cards or the page change.
  useStore((s) => s.domElements);
  useStore((s) => s.currentPageIndex);
  // While teaching the dock has the arrows, and the caption sits above the dock, off the card's title.
  const teaching = useTeaching((s) => s.phase === 'mengajar');
  const next = screen || teaching || !isAmbientActive ? null : upcomingStep();

  /** The teacher switching the microphone: remembered, so a reload does not need a click. */
  const toggle = useCallback(() => {
    try { localStorage.setItem(MIC_KEY, useStore.getState().isHandsFreeListening ? '0' : '1'); } catch { /* storage blocked */ }
    toggleAmbient();
  }, [toggleAmbient]);

  useEffect(() => {
    useVoice.setState({ active: isAmbientActive, heard: interimCaption, toggle });
  }, [isAmbientActive, interimCaption, toggle]);

  useEffect(() => {
    let wanted = false;
    try { wanted = localStorage.getItem(MIC_KEY) === '1'; } catch { /* storage blocked */ }
    if (wanted && hasSpeechRecognition() && !useStore.getState().isHandsFreeListening) toggleAmbient();
  }, []);

  // Hold right Alt to talk. Taken before the page sees it, and kept from opening the browser menu.
  useEffect(() => {
    let held = false;
    const drop = () => {
      if (!held) return;
      held = false;
      cancelTalk();
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'AltRight') {
        // Another key means AltGr typing or a shortcut. Windows adds a left Ctrl of its own to AltGr.
        if (e.code !== 'ControlLeft') drop();
        return;
      }
      e.preventDefault();
      if (held || e.repeat) return;
      held = true;
      // Commands act on the board, which the first screen covers.
      if (planning) announce('Buka papan dulu, lalu tahan Alt kanan.');
      else startTalk();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'AltRight') return;
      e.preventDefault();
      if (!held) return;
      held = false;
      endTalk();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', drop);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', drop);
    };
  }, [startTalk, endTalk, cancelTalk, planning]);

  useEffect(() => {
    if (isAmbientActive && !hasSpeechRecognition()) {
      announce('Browser ini tidak punya pengenal suara, jadi rekaman dikirim ke server Trido untuk dikenali.');
    }
  }, [isAmbientActive]);

  const idle = say || (isAmbientActive ? 'Mendengarkan. Mulai dengan "Trido", atau tahan Alt kanan.' : '');
  const text = interimCaption || (isTalking ? 'Silakan bicara, lalu lepas Alt kanan.' : idle);

  return (
    <div className={`fixed ${teaching ? 'bottom-32' : 'top-24'} inset-x-0 z-[110] flex flex-col items-center gap-2 px-4 pointer-events-none font-sans`}>
      <div role="status" aria-live="polite">
        {text && (
          <div className={`pointer-events-auto flex items-center gap-3 max-w-[min(92vw,36rem)] pl-4 ${pending || isAmbientActive ? 'pr-1.5' : 'pr-5'} py-1.5 bg-ink text-white rounded-full shadow-float`}>
            {(isAmbientActive || isTalking) && <Ear size={18} className="shrink-0 text-sun" />}
            <span className={`text-sm font-semibold line-clamp-2 py-2 ${interimCaption ? 'italic' : ''}`}>{text}</span>
            {pending && <Button variant="primary" onClick={cancelSend}>Batal</Button>}
            {isAmbientActive && <Button variant="secondary" onClick={() => { cancelSend(); toggle(); }}>Berhenti</Button>}
          </div>
        )}
      </div>
      {next && (
        <Button onClick={() => nextLessonStep('next')} className="pointer-events-auto max-w-[min(92vw,28rem)] shadow-lift">
          <span className="truncate">Berikutnya: {next}</span>
          <ChevronRight size={16} className="shrink-0" />
        </Button>
      )}
    </div>
  );
};
