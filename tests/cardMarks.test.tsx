import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CardMarks, findRange } from '../components/CardMarks';

const rect = { left: 10, top: 20, width: 60, height: 16, right: 70, bottom: 36, x: 10, y: 20, toJSON: () => ({}) } as DOMRect;

beforeEach(() => {
  Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList;
});
afterEach(cleanup);

describe('findRange', () => {
  it('finds words across formatting, ignoring case and accents', () => {
    const root = document.createElement('div');
    root.innerHTML = '<style>klorofil{}</style><p>Zat <b>Kloro</b>fil menyerap cahaya</p>';
    expect(findRange(root, 'klorofil')!.toString()).toBe('Klorofil');
    expect(findRange(root, 'gunung')).toBeNull();
  });
});

describe('CardMarks', () => {
  const content = () => {
    const ref = { current: document.createElement('div') };
    ref.current.innerHTML = '<p>Zat klorofil</p>';
    document.body.appendChild(ref.current);
    return ref;
  };

  it('draws a mark on the words and removes it when tapped', async () => {
    const onRemove = vi.fn();
    render(<CardMarks content={content()} marks={[{ id: 'm1', style: 'highlight', text: 'klorofil' }]} onRemove={onRemove} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    fireEvent.click(screen.getByRole('button', { name: 'Hapus tanda' }));
    expect(onRemove).toHaveBeenCalledWith('m1');
  });

  it('marks the whole card without covering what is under it', async () => {
    const { container } = render(<CardMarks content={content()} marks={[{ id: 'm2', style: 'circle', text: null }]} onRemove={() => {}} />);
    expect(container.querySelector('[data-mark="circle"]')!.className).toContain('pointer-events-none');
    expect(screen.getByRole('button', { name: 'Hapus tanda' })).toBeTruthy();
  });
});
