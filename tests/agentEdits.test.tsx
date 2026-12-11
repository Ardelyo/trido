/** Edits from the server-path AI, run through the real action processor onto the board. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useAgentProcessor } from '../hooks/useAgentProcessor';
import { useStore } from '../store';

const canvas = { getObjects: () => [], requestRenderAll: () => {}, discardActiveObject: () => {}, setActiveObject: () => {}, toJSON: () => ({}) };

const place = (componentType: string, config: Record<string, unknown>) =>
  useStore.setState({ domElements: { w1: { id: 'w1', html: '', componentType, config, x: 100, y: 100, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1 } } } as any);

const run = async (type: string, payload: Record<string, unknown>) => {
  useStore.getState().addAction({ id: `a_${Math.random()}`, type, payload, status: 'PENDING' } as any);
  await waitFor(() => expect(useStore.getState().actionQueue).toHaveLength(0), { timeout: 4000 });
  await waitFor(() => expect(useStore.getState().isActing).toBe(false), { timeout: 4000 });
};

const config = () => useStore.getState().domElements.w1.config as any;
let unmount = () => {};

beforeEach(() => {
  useStore.setState({ actionQueue: [], isActing: false, messages: [] } as any);
  unmount = renderHook(() => useAgentProcessor({ current: canvas })).unmount;
});
afterEach(() => unmount());

describe('updating an app', () => {
  const app = { title: 'Bandul', html: '<p>a</p>', js: 'var a = 1;' };

  it('takes code that works', async () => {
    place('INTERACTIVE_APP', app);
    await run('EDIT_HTML', { objectId: 'w1', config: { js: 'var a = 2;' } });
    expect(config().js).toBe('var a = 2;');
  });

  it('keeps the working app when the new code does not parse, and says so', async () => {
    place('INTERACTIVE_APP', app);
    await run('EDIT_HTML', { objectId: 'w1', config: { js: 'function (' } });
    expect(config().js).toBe('var a = 1;');
    expect(JSON.stringify(useStore.getState().messages)).toContain('tidak saya ubah');
  });

  it('still renames an older app that would not pass today', async () => {
    place('INTERACTIVE_APP', { ...app, html: '<script src="https://cdn.example/x.js"></script>' });
    await run('EDIT_HTML', { objectId: 'w1', config: { title: 'Baru' } });
    expect(config().title).toBe('Baru');
  });
});
