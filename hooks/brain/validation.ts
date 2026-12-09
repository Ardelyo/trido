import { sanitizeMermaidCode } from '../../utils/mermaidSanitizer';

// ============================================================================
// TOOL CALL VALIDATION & AUTO-CORRECTION
// ============================================================================
export interface ToolCallError {
  tool: string;
  error: string;
  suggestedFix?: any;
}

export const validateAndFixToolCall = (call: any): { valid: boolean; fixed?: any; error?: string } => {
  const args = call.args || {};
  switch (call.name) {
    case 'render_mermaid':
      if (!args.code) {
        return {
          valid: false,
          error: 'Missing required code for render_mermaid',
          fixed: { ...args, code: 'mindmap\n  root((Peta Konsep))\n    Cabang 1\n    Cabang 2' },
        };
      }
      args.code = sanitizeMermaidCode(args.code, args.title || 'Peta Konsep');
      return { valid: true };

    case 'add_mindmap_node':
      if (!args.text) {
        return {
          valid: false,
          error: 'Missing required field: text',
          fixed: { ...args, text: 'Node baru' },
        };
      }
      // ✅ FIX: Match exactly what aiTools.ts defines
      const validStyles = ['MAIN_TOPIC', 'SUBTOPIC', 'DETAIL', 'HIGHLIGHT'];
      if (args.style && !validStyles.includes(args.style)) {
        return {
          valid: false,
          error: `Invalid style: ${args.style}`,
          fixed: {
            ...args,
            // Smart fallback based on whether it has a parent
            style: args.parentNodeText ? 'SUBTOPIC' : 'MAIN_TOPIC',
          },
        };
      }
      return { valid: true };

    case 'add_component':
      if (!args.componentType) {
        return {
          valid: false,
          error: 'Missing componentType',
          fixed: { ...args, componentType: 'MARKDOWN_NOTE' },
        };
      }
      if (args.configJson) {
        try {
          JSON.parse(args.configJson);
        } catch (_) {
          return {
            valid: false,
            error: 'Invalid configJson string',
            fixed: { ...args, configJson: '{}' },
          };
        }
      }
      return { valid: true };

    case 'modify_object':
      if (!args.objectId && !args.elementText) {
        return {
          valid: false,
          error: 'Missing objectId or elementText for modify_object',
          fixed: null,
        };
      }
      const validActions = [
        'MOVE_TO_GRID',
        'DELETE',
        'UPDATE_TEXT',
        'RESIZE',
        'RESIZE_OBJECT',
        'CHANGE_COLOR',
        'CHANGE_STROKE',
      ];
      if (!args.action || !validActions.includes(args.action)) {
        return {
          valid: false,
          error: `Invalid action: ${args.action}`,
          fixed: { ...args, action: 'MOVE_TO_GRID', value: 'CENTER' },
        };
      }
      return { valid: true };

    case 'add_interactive_app':
      if (!args.html && !args.js) {
        return {
          valid: false,
          error: 'Empty interactive app code',
          fixed: { ...args, html: '<h3>Aplikasi Kustom</h3>' },
        };
      }
      return { valid: true };

    case 'add_text_label':
      if (!args.text) {
        return {
          valid: false,
          error: 'Missing text in add_text_label',
          fixed: { ...args, text: 'Label' },
        };
      }
      return { valid: true };

    default:
      return { valid: true };
  }
};
