import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { Button, IconButton, buttonClass } from '../components/ui/Button';

describe('Button', () => {
  it('is a real button that does not submit a form by accident', () => {
    render(<Button>Simpan</Button>);
    expect(screen.getByRole('button', { name: 'Simpan' })).toHaveAttribute('type', 'button');
  });

  it('is never shorter than the touch target token, and has no smaller size', () => {
    const { container } = render(<Button variant="primary">Asisten</Button>);
    expect(container.querySelector('button')!.className).toContain('min-h-(--hit)');
    expect(buttonClass('ghost')).toContain('min-h-(--hit)');
  });

  it('runs onClick, and does nothing when disabled', () => {
    const go = vi.fn();
    const { rerender } = render(<Button onClick={go}>Ok</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(go).toHaveBeenCalledTimes(1);
    rerender(<Button onClick={go} disabled>Ok</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('tells a screen reader when it is on', () => {
    render(<Button pressed>Asisten</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
  });

  it('only the primary variant is filled with the brand colour', () => {
    expect(buttonClass('primary')).toContain('bg-trido');
    for (const v of ['secondary', 'ghost'] as const) expect(buttonClass(v)).not.toMatch(/\bbg-trido\b/);
  });

  it('shows the focus ring in the brand highlight colour', () => {
    expect(buttonClass('secondary')).toContain('focus-visible:ring-sun');
  });
});

describe('caller classes win over the defaults', () => {
  it('"hidden sm:inline-flex" really hides it below sm', () => {
    const c = buttonClass('ghost', 'hidden sm:inline-flex').split(/\s+/);
    expect(c).toContain('hidden');
    expect(c).toContain('sm:inline-flex');
    expect(c).not.toContain('inline-flex');
  });
  it('an IconButton can be hidden the same way', () => {
    render(<IconButton label="Simpan" icon={<span>x</span>} className="sm:hidden" />);
    const c = screen.getByRole('button').className.split(/\s+/);
    expect(c).toContain('sm:hidden');
  });
});

describe('IconButton', () => {
  it('is named by its label, for screen readers and the tooltip', () => {
    render(<IconButton label="Tutup" icon={<span>x</span>} />);
    const b = screen.getByRole('button', { name: 'Tutup' });
    expect(b).toHaveAttribute('title', 'Tutup');
  });

  it('is a square at least as big as the touch target', () => {
    render(<IconButton label="Tutup" icon={<span>x</span>} />);
    expect(screen.getByRole('button').className).toContain('size-(--hit)');
  });
});

describe('touch target tokens', () => {
  const css = readFileSync('index.css', 'utf8');
  it('are 44 px by default and 56 px in Kelas mode', () => {
    expect(css).toMatch(/:root\s*\{\s*--hit:\s*2\.75rem;\s*\}/);
    expect(css).toMatch(/\[data-density="kelas"\]\s*\{\s*--hit:\s*3\.125rem;\s*font-size:\s*112\.5%;\s*\}/);
  });
});
