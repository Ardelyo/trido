import React, { useId } from 'react';
import { Button } from './Button';

/**
 * The pieces a settings page is made of, in the same look as the planning page: a white block with
 * one heading, and rows a finger can hit.
 */
export const inputClass =
  'w-full min-h-(--hit) rounded-control border border-ink/20 bg-white px-3.5 text-base text-ink outline-none focus-visible:ring-2 focus-visible:ring-sun';

export const Group: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="rounded-sheet bg-white p-5 sm:p-6">
    <h2 className="font-display text-lg font-bold text-ink">{title}</h2>
    {hint && <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-ink/65">{hint}</p>}
    <div className="mt-4 space-y-5">{children}</div>
  </section>
);

export const Field: React.FC<{ label: string; hint?: string; children: (id: string) => React.ReactNode }> = ({ label, hint, children }) => {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">{label}</label>
      {children(id)}
      {hint && <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-ink/65">{hint}</p>}
    </div>
  );
};

/** One of a few answers, all visible. */
export function Choice<T extends string>({ label, hint, value, options, onChange }: {
  label: string; hint?: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="mb-1.5 text-sm font-semibold text-ink">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, text]) => (
          <Button key={v} pressed={v === value} onClick={() => onChange(v)} className={v === value ? 'border-trido bg-trido/10 text-trido hover:bg-trido/10' : ''}>{text}</Button>
        ))}
      </div>
      {hint && <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-ink/65">{hint}</p>}
    </div>
  );
}

/** On or off. The whole row is the switch. */
export const SwitchRow: React.FC<{ label: string; hint?: string; on: boolean; onToggle: () => void }> = ({ label, hint, on, onToggle }) => (
  <Button variant="ghost" role="switch" aria-checked={on} onClick={onToggle} className="w-full justify-between gap-4 rounded-control px-2 py-2 -mx-2 text-left whitespace-normal">
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-ink">{label}</span>
      {hint && <span className="mt-1 block max-w-[60ch] text-sm font-normal leading-snug text-ink/65">{hint}</span>}
    </span>
    <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors ${on ? 'border-trido bg-trido' : 'border-ink/25 bg-white'}`}>
      <span className={`absolute top-0.5 size-5.5 rounded-full transition-all ${on ? 'left-[1.4rem] bg-sun' : 'left-0.5 bg-ink/40'}`} />
    </span>
  </Button>
);
