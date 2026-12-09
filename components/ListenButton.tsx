import React from 'react';
import { Ear } from 'lucide-react';
import { useVoice } from '../services/voice';
import { Button } from './ui/Button';

/** Switches "Hey Trido" on and off. Visible to everyone, not only in Mode Asistif. */
export const ListenButton: React.FC = () => {
  const active = useVoice((s) => s.active);
  const toggle = useVoice((s) => s.toggle);
  return (
    <Button
      variant={active ? 'primary' : 'secondary'}
      pressed={active}
      icon={<Ear size={18} />}
      onClick={toggle}
      aria-label="Hey Trido: perintah suara"
      title='Dengarkan perintah suara. Mulai dengan "Trido".'
      className="shrink-0"
    >
      <span className="hidden sm:inline">Hey Trido</span>
    </Button>
  );
};
