import { describe, expect, it } from 'vitest';
import * as facade from '../server/aiTools';
import { tools } from '../server/tools/registry';

describe('server/tools split', () => {
  it('facade keeps the public symbols', () => {
    for (const k of ['Type', 'MODEL_CAPABILITIES', 'getCapability', 'tools', 'buildSystemInstruction', 'validateFunctionCalls',
      'extractThinking', 'SELF_CORRECT_INTENT', 'SELF_CORRECT_TOOL_NAMES', 'MAX_BOARD_OBSERVATION_CHARS', 'isSelfCorrectIntent',
      'getToolsForIntent', 'filterCallsForIntent', 'sanitizeBoardObservation', 'buildSelfCorrectInstruction',
      'applyIntentToSystemInstruction']) {
      expect(facade, k).toHaveProperty(k);
    }
    expect(facade.tools).toBe(tools);
  });

  it('keeps the declaration order stable', () => {
    expect(tools.map(t => t.name)).toEqual([
      'render_mermaid', 'connect_nodes', 'add_text_label', 'pan_camera', 'add_component', 'update_component',
      'edit_component', 'modify_object', 'relayout_mindmap', 'reorganize_canvas', 'add_interactive_app', 'drag_element',
      'drag_all_elements', 'click_element', 'create_shape', 'render_markmap', 'mark_attendance', 'spin_wheel',
      'plot_math_function', 'update_scoreboard'
    ]);
    expect(new Set(tools.map(t => t.name)).size).toBe(tools.length);
  });

  it('self-correct intent only exposes layout tools', () => {
    expect(facade.getToolsForIntent('self_correct').map(t => t.name).sort()).toEqual([...facade.SELF_CORRECT_TOOL_NAMES].sort());
    expect(facade.getToolsForIntent(undefined)).toBe(tools);
  });
});
