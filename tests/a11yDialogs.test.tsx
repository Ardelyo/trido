import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import React, { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ShareDialog } from '../components/ShareDialog';
import { QuickGuideModal } from '../components/QuickGuideModal';
import { Modal } from '../components/a11y/Modal';
import { useStore } from '../store';

beforeEach(() => {
  useStore.setState({ language: 'id' } as any);
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ primaryIp: 'localhost', addresses: [], port: 3030, primaryUrl: '', hostname: 'x' }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const key = (el: Element | null, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(el ?? document.body, { key: k, ...init });
  });

/** Opener button + dialog, like the real app. */
const Harness: React.FC<{ children: (open: boolean, close: () => void) => React.ReactNode }> = ({ children }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>opener</button>
      {children(open, () => setOpen(false))}
    </>
  );
};

describe('ConfirmDialog (alertdialog)', () => {
  const setup = (onConfirm = vi.fn(), onCancel = vi.fn()) => {
    const ui = render(
      <Harness>
        {(open, close) => (
          <ConfirmDialog
            isOpen={open}
            title="Hapus widget?"
            message="Tidak bisa dibatalkan."
            confirmLabel="Hapus"
            cancelLabel="Batal"
            onConfirm={() => { onConfirm(); close(); }}
            onCancel={() => { onCancel(); close(); }}
          />
        )}
      </Harness>,
    );
    const opener = screen.getByText('opener');
    opener.focus();
    fireEvent.click(opener);
    return { ...ui, opener, onConfirm, onCancel };
  };

  it('is a labelled, described, modal alertdialog and moves focus to the safe (cancel) action', async () => {
    setup();
    const dlg = await screen.findByRole('alertdialog', { name: 'Hapus widget?' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(dlg).toHaveAccessibleDescription('Tidak bisa dibatalkan.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Batal' })).toHaveFocus());
  });

  it('traps Tab / Shift+Tab inside the dialog', async () => {
    setup();
    await screen.findByRole('alertdialog');
    const cancel = screen.getByRole('button', { name: 'Batal' });
    const confirm = screen.getByRole('button', { name: 'Hapus' });
    confirm.focus();
    key(confirm, 'Tab'); // last -> first
    expect(cancel).toHaveFocus();
    key(cancel, 'Tab', { shiftKey: true }); // first -> last
    expect(confirm).toHaveFocus();
  });

  it('Escape cancels and focus returns to the opener', async () => {
    const { opener, onCancel } = setup();
    await screen.findByRole('alertdialog');
    key(document.activeElement, 'Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(opener).toHaveFocus();
  });
});

describe('ShareDialog', () => {
  it('opens as a labelled modal dialog with tabs, traps focus, closes on Escape and restores focus', async () => {
    const onClose = vi.fn();
    const ui = render(
      <Harness>
        {(open, close) => <ShareDialog isOpen={open} onClose={() => { onClose(); close(); }} roomId="ABC123" />}
      </Harness>,
    );
    const opener = screen.getByText('opener');
    opener.focus();
    fireEvent.click(opener);

    const dlg = await screen.findByRole('dialog', { name: /Bagikan/ });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(/QR/);
    expect(dlg.contains(document.activeElement)).toBe(true);

    // 30 Tabs from the last control never leave the dialog
    const focusables = Array.from(dlg.querySelectorAll<HTMLElement>('button, input, a[href]')).filter((e) => !e.hasAttribute('disabled') && e.tabIndex >= 0);
    const last = focusables[focusables.length - 1];
    last.focus();
    key(last, 'Tab');
    expect(focusables[0]).toHaveFocus();

    // Arrow keys move between tabs (roving tabindex)
    const qrTab = screen.getByRole('tab', { name: /QR/ });
    qrTab.focus();
    key(qrTab, 'ArrowRight');
    await waitFor(() => expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(/Tautan/));

    key(document.activeElement, 'Escape');
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(opener).toHaveFocus();
    ui.unmount();
  });
});

describe('QuickGuideModal', () => {
  it('is a modal dialog labelled by its title; Escape closes; the category filter buttons expose pressed state', async () => {
    const onClose = vi.fn();
    render(
      <Harness>
        {(open, close) => <QuickGuideModal isOpen={open} onClose={() => { onClose(); close(); }} />}
      </Harness>,
    );
    const opener = screen.getByText('opener');
    opener.focus();
    fireEvent.click(opener);
    const dlg = await screen.findByRole('dialog', { name: /Panduan Penggunaan Trido/ });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    const filters = screen.getAllByRole('button', { pressed: true });
    expect(filters.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('searchbox', { name: 'Cari panduan' })).toBeInTheDocument();
    // the keyboard / accessibility guide card exists
    expect(screen.getByText('Keyboard & Aksesibilitas')).toBeInTheDocument();
    key(document.activeElement, 'Escape');
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(opener).toHaveFocus();
  });
});

describe('Modal helper', () => {
  it('backdrop click closes (dismissOnBackdrop) and can be disabled', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open onClose={onClose} label="Tes" panelClassName="p-4">
        <button>satu</button>
      </Modal>,
    );
    await screen.findByRole('dialog', { name: 'Tes' });
    const backdrop = document.querySelector('[aria-hidden="true"].fixed') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(
      <Modal open onClose={onClose} label="Tes" dismissOnBackdrop={false} panelClassName="p-4">
        <button>satu</button>
      </Modal>,
    );
    fireEvent.click(document.querySelector('[aria-hidden="true"].fixed') as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stacked modals: Escape only closes the innermost one', async () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <>
        <Modal open onClose={outer} label="Luar"><button>luar</button></Modal>
        <Modal open onClose={inner} label="Dalam"><button>dalam</button></Modal>
      </>,
    );
    await screen.findByRole('dialog', { name: 'Dalam' });
    key(document.activeElement, 'Escape');
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});
