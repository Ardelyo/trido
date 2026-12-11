import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AppBuilderTool } from '../components/AppBuilderTool';
import { APP_ERROR_MESSAGE, APP_READY_MESSAGE } from '../services/appDocument';
import { useStore } from '../store';

const CONFIG = { title: 'Ayunan bandul', html: '<input type="range">', js: 'var a = 1;' };

const frame = () => screen.getByTitle('Ayunan bandul') as HTMLIFrameElement;

/** A message as the browser delivers it when `source` posts to the page. */
const post = (data: unknown, source: unknown) =>
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: source as Window })); });

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ chatInputText: '', isAiDrawerOpen: false });
});

describe('AppBuilderTool', () => {
  it('shows the app sandboxed, with the two controls a class needs', () => {
    render(<AppBuilderTool config={CONFIG} />);
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame().getAttribute('srcdoc')).toContain('Content-Security-Policy');
    expect(screen.getByRole('button', { name: 'Ulangi' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lihat kode' })).toBeInTheDocument();
  });

  it('shows the code only when the teacher asks', () => {
    render(<AppBuilderTool config={CONFIG} />);
    expect(screen.queryByText('var a = 1;')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lihat kode' }));
    expect(screen.getByText('var a = 1;')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tutup kode' })).toBeInTheDocument();
  });

  it('says when the app breaks and hands the problem to the assistant', () => {
    render(<AppBuilderTool config={CONFIG} />);
    post({ type: APP_ERROR_MESSAGE, message: 'draw is not defined' }, (frame().contentWindow as any));
    expect(screen.getByRole('alert')).toHaveTextContent('Aplikasi ini bermasalah');
    fireEvent.click(screen.getByRole('button', { name: 'Minta Trido memperbaiki' }));
    expect(useStore.getState().chatInputText).toContain('Ayunan bandul');
    expect(useStore.getState().chatInputText).toContain('draw is not defined');
    expect(useStore.getState().isAiDrawerOpen).toBe(true);
  });

  it('ignores messages from anywhere else', () => {
    render(<AppBuilderTool config={CONFIG} />);
    post({ type: APP_ERROR_MESSAGE, message: 'palsu' }, window);
    post({ type: 'lain', message: 'x' }, (frame().contentWindow as any));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('AppBuilderTool: an app that froze the board last time', () => {
  it('does not start it again by itself', () => {
    // A frozen page never gets to tidy up, so the card is never unmounted here.
    render(<AppBuilderTool config={CONFIG} />);
    const next = render(<AppBuilderTool config={CONFIG} />);
    expect(next.container.querySelector('iframe')).toBeNull();
    expect(next.getByText(/tidak selesai dimuat/)).toBeInTheDocument();
    fireEvent.click(next.getByRole('button', { name: 'Jalankan' }));
    expect(next.container.querySelector('iframe')).not.toBeNull();
  });

  it('starts normally once the app has said it is running', () => {
    render(<AppBuilderTool config={CONFIG} />);
    post({ type: APP_READY_MESSAGE }, frame().contentWindow);
    const next = render(<AppBuilderTool config={CONFIG} />);
    expect(next.container.querySelector('iframe')).not.toBeNull();
  });

  it('starts normally after the card was simply closed', () => {
    render(<AppBuilderTool config={CONFIG} />).unmount();
    const next = render(<AppBuilderTool config={CONFIG} />);
    expect(next.container.querySelector('iframe')).not.toBeNull();
  });
});

