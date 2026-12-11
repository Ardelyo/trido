import React from 'react';
import { Ear } from 'lucide-react';
import { announce, useVoice } from '../services/voice';
import { useStore } from '../store';
import { Button } from './ui/Button';

/** Switches "Hey Trido" on and off. Visible to everyone, not only in Mode Asistif. */
export const ListenButton: React.FC<{ iconOnly?: boolean }> = ({ iconOnly }) => {
  const active = useVoice((s) => s.active);
  const toggle = useVoice((s) => s.toggle);
  return (
    <Button
      variant={active ? 'primary' : 'secondary'}
      pressed={active}
      icon={<Ear size={18} />}
      // One microphone at a time: dictation first, then "Hey Trido".
      onClick={() => (!active && useStore.getState().isVoiceListening ? announce('Selesaikan dikte dulu, lalu tekan Hey Trido lagi.') : toggle())}
      aria-label="Hey Trido: perintah suara"
      title='Dengarkan perintah suara. Mulai dengan "Trido". Atau tahan Alt kanan lalu bicara.'
      className={iconOnly ? 'size-(--hit) shrink-0 px-0' : 'shrink-0'}
    >
      {!iconOnly && <span className="hidden sm:inline">Hey Trido</span>}
    </Button>
  );
};
