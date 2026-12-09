import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { Presentation, Square } from 'lucide-react';
import { useDensity, applyDensity } from '../services/density';
import { SidebarItem } from '../components/SidebarItem';

describe('density (Siapkan / Kelas)', () => {
  beforeEach(() => {
    localStorage.clear();
    useDensity.getState().setDensity('siapkan');
  });

  it('Kelas sets data-density on the page and is remembered on this device', () => {
    useDensity.getState().toggleDensity();
    expect(useDensity.getState().density).toBe('kelas');
    expect(document.documentElement.dataset.density).toBe('kelas');
    expect(localStorage.getItem('trido_density')).toBe('kelas');
  });

  it('toggling back to Siapkan removes the attribute', () => {
    useDensity.getState().setDensity('kelas');
    useDensity.getState().toggleDensity();
    expect(useDensity.getState().density).toBe('siapkan');
    expect(document.documentElement.dataset.density).toBeUndefined();
  });

  it('applyDensity never throws without a document', () => {
    expect(() => applyDensity('kelas')).not.toThrow();
  });

  it('Kelas scales the root font and sets a 56 px target at that size', () => {
    const css = readFileSync('index.css', 'utf8');
    const rule = css.match(/\[data-density="kelas"\]\s*\{([^}]*)\}/)![1];
    expect(rule).toMatch(/font-size:\s*112\.5%/);
    const hit = parseFloat(rule.match(/--hit:\s*([\d.]+)rem/)![1]);
    expect(hit * 18).toBeGreaterThanOrEqual(56);
  });
});

describe('SidebarItem', () => {
  it('a screen is marked current and filled; a setting is a switch and never filled', () => {
    const { rerender } = render(<SidebarItem icon={Square} label="Papan Tulis" active onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Papan Tulis' })).toHaveAttribute('aria-current', 'page');

    rerender(<SidebarItem icon={Presentation} label="Mode Kelas" pressed onClick={() => {}} />);
    const b = screen.getByRole('button', { name: 'Mode Kelas' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(b).not.toHaveAttribute('aria-current');
    expect(b.querySelector('.bg-trido.shadow-float')).toBeNull();
  });

  it('is at least the touch target high, and its text uses a rem size so Kelas can scale it', () => {
    render(<SidebarItem icon={Square} label="Riwayat" onClick={() => {}} />);
    const b = screen.getByRole('button', { name: 'Riwayat' });
    expect(b.className).toContain('min-h-(--hit)');
    expect(screen.getByText('Riwayat').className).toMatch(/\btext-sm\b/);
  });

  it('fires onClick', () => {
    let n = 0;
    render(<SidebarItem icon={Presentation} label="Mode Kelas" pressed={false} onClick={() => n++} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mode Kelas' }));
    expect(n).toBe(1);
  });
});

describe('the sweep left the app chrome on the type scale', () => {
  it('no text under 12 px in the settings, export and chat screens', () => {
    for (const f of ['SettingsView', 'AgentSettingsSection', 'ExportDialog', 'ChatMessageItem', 'HistoryView']) {
      const src = readFileSync(`components/${f}.tsx`, 'utf8');
      expect(src.match(/text-\[(?:8|9|10|10\.5|11|11\.5)px\]/g) ?? [], f).toHaveLength(0);
    }
  });
});
