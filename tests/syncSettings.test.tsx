import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { SyncSettings } from '../components/SyncSettings';

const mockStatus = (enabled: boolean) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ enabled }), { status: 200, headers: { 'content-type': 'application/json' } })
  );

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('SyncSettings', () => {
  it('explains how to enable sync when the server has it disabled (and offers no form)', async () => {
    mockStatus(false);
    render(<SyncSettings lang="id" />);
    expect(await screen.findByText(/TRIDO_SYNC=1/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
  });

  it('shows labelled passphrase fields, the unrecoverable-data warning and a live status region', async () => {
    mockStatus(true);
    render(<SyncSettings lang="id" />);
    const pass = await screen.findByLabelText('Passphrase');
    expect(pass).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Ulangi passphrase')).toBeInTheDocument();
    expect(screen.getByText(/lupa passphrase = data tidak bisa dipulihkan/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');

    // strength hint reacts, and mismatch is announced
    fireEvent.change(pass, { target: { value: 'abc' } });
    expect(screen.getByText(/Sangat lemah/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ulangi passphrase'), { target: { value: 'xyz' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/tidak sama/);

    fireEvent.click(screen.getByLabelText('Tampilkan passphrase'));
    expect(pass).toHaveAttribute('type', 'text');
  });

  it('renders English strings', async () => {
    mockStatus(true);
    render(<SyncSettings lang="en" />);
    await waitFor(() => expect(screen.getByLabelText('Repeat passphrase')).toBeInTheDocument());
    expect(screen.getByText(/forgotten passphrase = data cannot be recovered/i)).toBeInTheDocument();
  });

  it('keeps interactive targets at least 44px', async () => {
    mockStatus(true);
    render(<SyncSettings lang="id" />);
    const btn = await screen.findByRole('button', { name: 'Sambungkan' });
    expect(btn.className).toContain('min-h-[44px]');
    expect(screen.getByLabelText('Passphrase').className).toContain('min-h-[44px]');
  });
});
