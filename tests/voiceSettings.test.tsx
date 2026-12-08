import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../hooks/useAiStatus', () => ({
  useAiStatus: () => ({ ollamaStatus: { models: [] }, mode: 'unavailable' })
}));

import { SettingsView } from '../components/SettingsView';
import { VOICE_ENGINE_KEY } from '../hooks/offlineVoice';
import { useStore } from '../store';

beforeEach(() => {
  localStorage.removeItem(VOICE_ENGINE_KEY);
  useStore.setState({ language: 'id', aiPreference: 'vertex' } as any);
});

describe('Settings: voice engine selector', () => {
  it('shows the selector with a privacy note and persists the choice on save', () => {
    render(<SettingsView onClose={vi.fn()} />);
    fireEvent.click(screen.getByText(/Audio/i, { selector: 'button *, button' }));
    const group = screen.getByRole('radiogroup', { name: /Mesin pengenalan suara/ });
    expect(group).toBeInTheDocument();
    expect(screen.getByText(/Privasi: hanya mesin Offline dengan AI Ollama/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Otomatis/ })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('radio', { name: /Offline \(di perangkat\)/ }));
    expect(screen.getByRole('radio', { name: /Offline \(di perangkat\)/ })).toHaveAttribute('aria-checked', 'true');
    // not persisted until saved
    expect(localStorage.getItem(VOICE_ENGINE_KEY)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Simpan/i }));
    expect(localStorage.getItem(VOICE_ENGINE_KEY)).toBe('offline');
  });
});
