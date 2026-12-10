import React from 'react';
import { Check } from 'lucide-react';

const STEPS = ['Rencanakan', 'Siapkan', 'Mengajar', 'Ringkasan'];

/** Where the teacher is in the four steps. It informs; the buttons next to it act. */
export const Stepper: React.FC<{ current: number }> = ({ current }) => (
  <ol aria-label="Langkah pelajaran" className="flex items-center gap-1 rounded-full bg-ink/5 p-1">
    {STEPS.map((name, i) => (
      <li
        key={name}
        aria-current={i === current ? 'step' : undefined}
        className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-2.5 text-sm font-semibold ${i === current ? 'bg-white text-ink shadow-lift' : 'text-ink/65'}`}
      >
        <span className={`grid size-6 place-items-center rounded-full text-xs ${i === current ? 'bg-trido text-white' : i < current ? 'bg-emerald-700 text-white' : 'bg-white text-ink/65'}`}>
          {i < current ? <Check size={14} strokeWidth={3} aria-hidden /> : i + 1}
        </span>
        <span className={i === current ? '' : 'hidden 2xl:inline'}>{name}</span>
      </li>
    ))}
  </ol>
);
