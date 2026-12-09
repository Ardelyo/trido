import { describe, expect, it } from 'vitest';
import { createCallConverter } from '../hooks/brain/callConverter';
import { validateAndFixToolCall } from '../hooks/brain/validation';
import { cleanModelText, synthesizeFallbackResponse } from '../hooks/brain/text';
import { createStreamMessageWriter } from '../hooks/brain/streamMessage';
import { buildEnrichedPrompt, buildLessonContext } from '../hooks/brain/promptBuilder';
import { isGlobalProcessing, setGlobalProcessing } from '../hooks/brain/lock';
import * as facade from '../hooks/useGeminiBrain';

const view = { tl: { x: 0, y: 0 }, br: { x: 900, y: 600 } };

describe('brain/callConverter', () => {
  it('de-duplicates identical calls and caps the turn', () => {
    const conv = createCallConverter({ ...view, maxCalls: 3 });
    const call = { name: 'add_text_label', args: { text: 'Hi', gridPosition: 'CENTER' } };
    expect(conv.push(call)).toHaveLength(1);
    expect(conv.push(call)).toHaveLength(0);
    expect(conv.push({ name: 'add_text_label', args: { text: 'B' } })).toHaveLength(1);
    expect(conv.push({ name: 'add_text_label', args: { text: 'C' } })).toHaveLength(0);
  });

  it('buffers mindmap nodes into one mermaid widget on flush and drops connectors', () => {
    const conv = createCallConverter({ ...view, maxCalls: 10 });
    expect(conv.push({ name: 'add_mindmap_node', args: { text: 'Root', style: 'MAIN_TOPIC' } })).toEqual([]);
    expect(conv.push({ name: 'add_mindmap_node', args: { text: 'Leaf', parentNodeText: 'Root' } })).toEqual([]);
    expect(conv.push({ name: 'connect_nodes', args: { fromNodeText: 'a', toNodeText: 'b' } })).toEqual([]);
    const out = conv.flush();
    expect(out.paths).toHaveLength(0);
    expect(out.mindmap).toHaveLength(1);
    expect(out.mindmap[0].payload.componentType).toBe('MERMAID_DIAGRAM');
  });

  it('maps modify_object MOVE_TO_GRID onto DRAG_OBJECT', () => {
    const conv = createCallConverter({ ...view, maxCalls: 5 });
    const [a] = conv.push({ name: 'modify_object', args: { objectId: 'x', action: 'MOVE_TO_GRID', value: 'TOP_LEFT' } });
    expect(a.type).toBe('DRAG_OBJECT');
    expect(a.payload).toMatchObject({ objectId: 'x', toX: 150, toY: 100 });
  });
});

describe('brain helpers', () => {
  it('validateAndFixToolCall repairs missing fields', () => {
    expect(validateAndFixToolCall({ name: 'add_text_label', args: {} })).toMatchObject({ valid: false, fixed: { text: 'Label' } });
    expect(validateAndFixToolCall({ name: 'unknown', args: {} })).toEqual({ valid: true });
  });

  it('text helpers', () => {
    expect(cleanModelText('```json\n{"textResponse":"Halo"}\n```')).toBe('Halo');
    expect(synthesizeFallbackResponse([], null)).toMatch(/bisa saya bantu/);
  });

  it('stream writer creates then updates one message', () => {
    const added: any[] = [];
    const w = createStreamMessageWriter(m => added.push(m));
    w.write('a');
    expect(added).toHaveLength(1);
    expect(w.id).toBe(added[0].id);
    w.cancelPendingFlush();
  });

  it('prompt builder and lock', () => {
    const p = buildEnrichedPrompt({ prompt: 'hi', intent: 'question', attachedDocument: null, lessonPlan: null, activeMindmapNodes: [] });
    expect(p).toBe('[USER INTENT: QUESTION]\n[USER MESSAGE]: hi');
    expect(buildLessonContext(null, [])).toBeUndefined();
    setGlobalProcessing(true);
    expect(isGlobalProcessing()).toBe(true);
    setGlobalProcessing(false);
  });

  it('facade keeps its exports', () => {
    for (const k of ['useGeminiBrain', 'classifyIntent', 'evaluateJevSystemOne', 'normalizeSpokenNumbers', 'stripConversationalPrefix']) {
      expect(facade, k).toHaveProperty(k);
    }
  });
});
