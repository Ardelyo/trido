import { describe, expect, it, vi } from 'vitest';
import { actionHandlers } from '../hooks/agent/handlers';
import { createFindTargetObject } from '../hooks/agent/findTarget';
import { isMindmapConnector, newConnectorId } from '../hooks/agent/connectors';
import { getBezierPoint } from '../hooks/agent/cursor';
import { handleResizeObject } from '../hooks/agent/handlers/layout';

describe('agent action registry', () => {
  it('registers a handler for every executable action type', () => {
    expect(Object.keys(actionHandlers).sort()).toEqual([
      'CLICK_ELEMENT', 'CREATE_IMAGE', 'CREATE_SHAPE', 'CREATE_SVG', 'DELETE_OBJECT', 'DRAG_ALL_ELEMENTS', 'DRAG_OBJECT',
      'DRAW_PATH', 'EDIT_COMPONENT', 'EDIT_HTML', 'MODIFY_PROPERTY', 'MOVE_CURSOR', 'PAN_CAMERA', 'REORGANIZE_CANVAS',
      'RELAYOUT_MINDMAP', 'RENDER_HTML', 'RESIZE_OBJECT', 'WRITE_TEXT'
    ].sort());
  });
});

describe('agent helpers', () => {
  it('tags mindmap connectors and recognises legacy ones', () => {
    expect(isMindmapConnector({ id: newConnectorId() })).toBe(true);
    expect(isMindmapConnector({ id: 'path_1700000000000_0.123' })).toBe(true);
    expect(isMindmapConnector({ id: 'path_1700000000000' })).toBe(false);
    expect(isMindmapConnector(null)).toBe(false);
  });

  it('bezier hits its endpoints', () => {
    const p = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }, { x: 30, y: 30 }] as const;
    expect(getBezierPoint(0, ...p)).toEqual({ x: 0, y: 0 });
    expect(getBezierPoint(1, ...p)).toEqual({ x: 30, y: 30 });
  });

  it('finds objects by id, then by normalised text', () => {
    const a = { id: 'a', type: 'textbox', text: '1. Fotosintesis!' };
    const b = { id: 'b', type: 'rect' };
    const canvas = { getObjects: () => [a, b] };
    const find = createFindTargetObject(canvas);
    expect(find('b')).toBe(b);
    expect(find(undefined, 'fotosintesis')).toBe(a);
    expect(find(undefined, 'nothing here')).toBeNull();
  });

  it('RESIZE_OBJECT scales a fabric object through execute()', async () => {
    const target = { id: 't', left: 5, top: 6, width: 100, height: 50, set: vi.fn(), setCoords: vi.fn(), type: 'rect' };
    const canvas = { requestRenderAll: vi.fn() };
    const execute = vi.fn(async (_x: number, _y: number, _l: string, fn: () => void) => { await fn(); });
    await handleResizeObject(
      { id: '1', type: 'RESIZE_OBJECT', status: 'PENDING', payload: { objectId: 't', width: 200, height: 25 } },
      { canvas, findTargetObject: () => target, execute, moveWidget: vi.fn() } as any
    );
    expect(execute).toHaveBeenCalledWith(5, 6, 'Resizing...', expect.any(Function));
    expect(target.set).toHaveBeenCalledWith({ scaleX: 2, scaleY: 0.5 });
  });
});
