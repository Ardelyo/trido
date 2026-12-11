/** Edits from the server-path AI, run through the real action processor onto the board. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useAgentProcessor } from '../hooks/useAgentProcessor';
import { useStore } from '../store';

// The processor plays its cursor animation for each action, about 3 s here and longer on a busy machine.
vi.setConfig({ testTimeout: 40_000 });
const PATIENCE = { timeout: 15_000 };

const canvas = { getObjects: () => [], requestRenderAll: () => {}, discardActiveObject: () => {}, setActiveObject: () => {}, toJSON: () => ({}) };

const place = (componentType: string, config: Record<string, unknown>) =>
  useStore.setState({ domElements: { w1: { id: 'w1', html: '', componentType, config, x: 100, y: 100, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1 } } } as any);

const run = async (type: string, payload: Record<string, unknown>) => {
  useStore.getState().addAction({ id: `a_${Math.random()}`, type, payload, status: 'PENDING' } as any);
  await waitFor(() => expect(useStore.getState().actionQueue).toHaveLength(0), PATIENCE);
  await waitFor(() => expect(useStore.getState().isActing).toBe(false), PATIENCE);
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

describe('editing a quiz card', () => {
  const quiz = { title: 'K', question: 'Q?', options: ['a', 'b', 'c', 'd'], correctIndex: 1, explanation: 'karena b', why: ['bukan a', '', 'bukan c', 'bukan d'] };
  const edit = (operation: string, index: number) => run('EDIT_COMPONENT', { objectId: 'w1', operation, index, text: 'z' });

  it('leaves no key behind when the right answer is removed', async () => {
    place('QUIZ_MULTIPLE_CHOICE', quiz);
    await edit('remove_option', 2);
    expect(config().options).toEqual(['a', 'c', 'd']);
    expect(config().correctIndex).toBeUndefined();
    expect(config().explanation).toBeUndefined();
  });

  it('leaves no old explanation when another answer becomes right', async () => {
    place('QUIZ_MULTIPLE_CHOICE', quiz);
    await edit('set_correct', 4);
    expect(config().correctIndex).toBe(3);
    expect(config().explanation).toBeUndefined();
    expect(config().why).toBeUndefined();
  });

  it.each([
    ['remove_option', 1, 1],
    ['add_option', 1, 3],
    ['add_option', -1, 2],
  ])('keeps a key saved under an old name on the same answer: %s %i', async (operation, index, expected) => {
    place('QUIZ_MULTIPLE_CHOICE', { question: 'Q?', options: ['a', 'b', 'c', 'd'], correct: 2 });
    await edit(operation, index);
    expect(config().correctIndex).toBe(expected);
    expect(config().options[config().correctIndex]).toBe('c');
    expect(config().correct).toBeUndefined();
  });

  it('removes an old-named key together with its answer', async () => {
    place('QUIZ_MULTIPLE_CHOICE', { question: 'Q?', options: ['a', 'b', 'c', 'd'], rightAnswerIndex: '2' });
    await edit('remove_option', 3);
    expect(config().rightAnswerIndex).toBeUndefined();
    expect(config().correctIndex).toBeUndefined();
  });
});

