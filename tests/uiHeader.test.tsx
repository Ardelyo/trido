import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { AiStatusBadge } from '../components/AiStatusBadge';

const READY = { mode: 'agent' as const, text: 'Agen Kelas · Gemini', detail: 'Agen Kelas aktif', ready: true, dot: 'bg-emerald-500', action: null };
const NOT_READY = { mode: 'unavailable' as const, text: 'AI belum siap', detail: 'Belum ada AI yang terhubung.', ready: false, dot: 'bg-amber-500', action: 'OPEN_SETTINGS' };

describe('AiStatusBadge', () => {
  it('ready: one quiet button that opens the settings', () => {
    const open = vi.fn();
    render(<AiStatusBadge status={READY} onPullModel={() => {}} onClick={open} />);
    const b = screen.getByRole('button', { name: /Agen Kelas · Gemini/ });
    fireEvent.click(b);
    expect(open).toHaveBeenCalled();
    expect(b.className).not.toMatch(/\bbg-trido\b|\bbg-amber/);
  });

  it('not ready: says so as text and offers one way out', () => {
    const open = vi.fn();
    render(<AiStatusBadge status={NOT_READY} onPullModel={() => {}} onClick={open} />);
    expect(screen.getByRole('status')).toHaveTextContent('AI belum siap');
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(open).toHaveBeenCalled();
    // No filled warning button, no tiny uppercase label.
    expect(buttons[0].className).not.toMatch(/bg-amber|bg-trido\b|uppercase|text-\[/);
  });

  it('offers to download the model when that is what is missing', () => {
    const pull = vi.fn();
    render(<AiStatusBadge status={{ ...NOT_READY, action: 'PULL_MODEL' }} onPullModel={pull} onClick={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Unduh model' }));
    expect(pull).toHaveBeenCalled();
  });
});

describe('the header', () => {
  const app = readFileSync('App.tsx', 'utf8');
  const header = app.slice(app.indexOf('<motion.header'), app.indexOf('</motion.header>'));

  it('has at most one filled button: Mulai mengajar, once there is a lesson', () => {
    expect(header).not.toMatch(/variant="primary"/);
    expect(header.match(/'primary'/g)).toHaveLength(1);
    expect(header).toMatch(/lessonReady \? 'primary' : 'secondary'\} onClick=\{startTeaching\}/);
  });

  it('uses no hand-built buttons and no glass blur', () => {
    expect(header).not.toMatch(/<button\b|<motion\.button\b/);
    expect(header).not.toMatch(/backdrop-blur/);
  });

  it('does not show the AI status while the Asisten drawer says it', () => {
    expect(header).toMatch(/statusConfig\.ready \|\| isAiDrawerOpen\s+\? <Stepper[^>]*>\s+: <AiStatusBadge/);
  });

  it('leaves out help, which the sidebar already has as Panduan Guru', () => {
    expect(header).not.toMatch(/HelpCircle/);
  });
});

describe('the Asisten drawer', () => {
  const app = readFileSync('App.tsx', 'utf8');
  it('no longer shows model file names or a cloud project name to a teacher', () => {
    expect(app).not.toMatch(/trido-model:latest|trido-gemma:2b/);
    expect(app).not.toMatch(/<code[^>]*>gemma4good/);
  });
  it('explains a missing AI once, with one button', () => {
    expect(app).toMatch(/!statusConfig\.ready && \(\s*<div role="status"/);
  });
});
