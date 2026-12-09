import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';
import { Screen } from '../components/ui/Screen';

afterEach(cleanup);

describe('Screen', () => {
  it('is a modal dialog named after its title, with a close button', () => {
    const close = vi.fn();
    render(<Screen title="Pengaturan" onClose={close}>isi</Screen>);
    expect(screen.getByRole('dialog', { name: 'Pengaturan' })).toHaveAttribute('aria-modal', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes on Esc', () => {
    const close = vi.fn();
    render(<Screen title="Panduan" onClose={close}>isi</Screen>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('leaves Esc to a confirm dialog on top of it, and to a field that used it', () => {
    const close = vi.fn();
    render(
      <>
        <Screen title="Riwayat" onClose={close}>
          <input aria-label="Nama" onKeyDown={(e) => e.preventDefault()} />
        </Screen>
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('Nama'), { key: 'Escape' });
    const confirm = document.createElement('div');
    confirm.setAttribute('role', 'alertdialog');
    document.body.appendChild(confirm);
    fireEvent.keyDown(window, { key: 'Escape' });
    confirm.remove();
    expect(close).not.toHaveBeenCalled();
  });

  it('only leaves the field on the first Esc, so typed values are not lost', () => {
    const close = vi.fn();
    render(<Screen title="Pengaturan" onClose={close}><input aria-label="Kunci" /></Screen>);
    const field = screen.getByLabelText('Kunci');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('marks the open tab and reports a tab change', () => {
    const onTab = vi.fn();
    render(
      <Screen title="Ekspor" onClose={() => {}} tabs={[{ id: 'a', label: 'Gambar' }, { id: 'b', label: 'Proyek' }]} tab="a" onTab={onTab}>
        isi
      </Screen>,
    );
    expect(screen.getByRole('tab', { name: 'Gambar' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Proyek' }));
    expect(onTab).toHaveBeenCalledWith('b');
  });

  it('gives focus back to whatever opened it', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = render(<Screen title="Bagikan" onClose={() => {}}>isi</Screen>);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
