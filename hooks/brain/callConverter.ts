import { useStore } from '../../store';
import type { Point, AgentAction } from '../../types';
import { createLogger } from '../../utils/logger';
import { sanitizeMermaidCode, cleanMermaidNodeLabel } from '../../utils/mermaidSanitizer';
import { convertToolCall } from './toolToAction';
import { validateAndFixToolCall, type ToolCallError } from './validation';

const logger = createLogger('gemini-brain');

// ============================================================================
// TOOL CALL -> AGENT ACTION CONVERSION
// Incremental: works for one streamed call at a time and for a whole batch (same code path as before).
// Handles validation, the per-turn call cap and de-duplication; the per-tool mapping lives in toolToAction.ts.
// ============================================================================
export interface CallConverterOptions {
  tl: Point;
  br: Point;
  /** Hard cap on accepted calls per AI turn. */
  maxCalls: number;
}

export interface CallConverter {
  /** Validates, caps, de-duplicates and converts ONE tool call; returns the actions that can run right away. */
  push(call: any): AgentAction[];
  /** Whole-turn actions (mindmap node groups, free connectors). Call once after the last `push`. */
  flush(): { paths: AgentAction[]; mindmap: AgentAction[] };
  /** Number of calls whose arguments had to be auto-corrected. */
  readonly correctedCount: number;
}

export const createCallConverter = ({ tl, br, maxCalls }: CallConverterOptions): CallConverter => {
  // ── Viewport center (world coords) ─────────────────────────────────────
  const centerX = (tl.x + br.x) / 2;
  const centerY = (tl.y + br.y) / 2;
  let lastWorldPos = { x: centerX, y: centerY };

  const getGridPos = (gridPos?: string) => {
    if (!gridPos) return lastWorldPos;
    const vWidth = br.x - tl.x;
    const vHeight = br.y - tl.y;
    const gw = vWidth / 3,
      gh = vHeight / 3;
    let pt = { x: tl.x + vWidth / 2, y: tl.y + vHeight / 2 };
    if (gridPos.includes('TOP')) pt.y = tl.y + gh / 2;
    if (gridPos.includes('BOTTOM')) pt.y = tl.y + vHeight - gh / 2;
    if (gridPos.includes('LEFT')) pt.x = tl.x + gw / 2;
    if (gridPos.includes('RIGHT')) pt.x = tl.x + vWidth - gw / 2;
    lastWorldPos = pt;
    return pt;
  };

  const errors: ToolCallError[] = [];
  const seenSigs = new Set<string>();
  const mindmapCalls: any[] = [];
  const connectBuffer: any[] = [];
  let accepted = 0;
  let seq = 0;

  const convertOther = (call: any, index: number): AgentAction | null =>
    convertToolCall(call, index, { getGridPos, centerX, centerY });

  return {
    push(rawCall: any): AgentAction[] {
      if (!rawCall) return [];
      let call = rawCall;

      // Stage 0: Validation & Auto-Correction
      const validation = validateAndFixToolCall(call);
      if (!validation.valid) {
        errors.push({ tool: call.name, error: validation.error!, suggestedFix: validation.fixed });
        logger.warn(`⚠️ AI tool call auto-corrected: ${call.name}`, {
          original: call.args,
          fixed: validation.fixed,
          reason: validation.error,
        });
        if (validation.fixed) call = { ...call, args: validation.fixed };
      }

      // Stage 1: Hard cap on total calls (Break-The-Limit: 60 in experimental, 18 standard)
      if (accepted >= maxCalls) {
        logger.warn(`[Cap] Dropping call beyond ${maxCalls}: ${call.name}`);
        return [];
      }
      accepted++;

      // Stage 2: Deduplication
      const args = call.args || {};
      // Only byte-identical calls are duplicates. A coarser signature (name/text/gridPosition…) used to
      // collapse legitimate calls, e.g. two text-less create_shape calls at different x/y.
      let sig: string;
      try {
        sig = `${call.name}:${JSON.stringify(args)}`;
      } catch {
        sig = `${call.name}:${seq}`;
      }
      if (seenSigs.has(sig)) {
        logger.warn(`[Dedup] Skipped: ${sig}`);
        return [];
      }
      seenSigs.add(sig);

      // Stage 3: mindmap nodes / free connectors depend on the whole turn: buffer them
      if (call.name === 'add_mindmap_node') {
        mindmapCalls.push(call);
        return [];
      }
      if (call.name === 'connect_nodes') {
        connectBuffer.push(call);
        return [];
      }

      const action = convertOther(call, seq++);
      return action ? [action] : [];
    },

    flush() {
      const pathActions: AgentAction[] = [];
      const mindmapActions: AgentAction[] = [];

      // 🛑 HARD RULE: Jika ada mindmap, buang SEMUA connect_nodes
      // (koneksi mindmap sudah auto-generate dari parentNodeText)
      let connectCalls = connectBuffer.splice(0);
      if (mindmapCalls.length > 0 && connectCalls.length > 0) {
        logger.warn(
          `[Safety] Dropped ${connectCalls.length} connect_nodes calls (mindmap present, connections auto-generated)`,
        );
        connectCalls = [];
      }

      // Validasi connect_nodes
      connectCalls = connectCalls.filter((c) => {
        const from = (c.args?.fromNodeText || '').trim();
        const to = (c.args?.toNodeText || '').trim();
        const direction = c.args?.direction;
        const hasCoords = typeof c.args?.fromX === 'number' || typeof c.args?.toX === 'number';

        if (hasCoords || direction) return true;

        const garbageValues = ['MAIN_TOPIC', 'SUBTOPIC', 'DETAIL', 'HIGHLIGHT', 'root', '//root//'];
        if (garbageValues.includes(from.toUpperCase()) || garbageValues.includes(to.toUpperCase())) {
          logger.warn(`[Safety] Rejected placeholder connect_nodes call: "${from}" -> "${to}"`);
          return false;
        }
        return Boolean(from || to);
      });

      // ── Mind map via Mermaid Engine (Pure Interactive Diagram) ─────────────
      if (mindmapCalls.length > 0) {
        const rootCall =
          mindmapCalls.find((c) => c.args.style === 'MAIN_TOPIC' || !c.args.parentNodeText) || mindmapCalls[0];
        const rootTitle = cleanMermaidNodeLabel(rootCall.args.text || 'Peta Konsep', 'Peta Konsep');

        let rawMermaid = `mindmap\n  root((${rootTitle}))\n`;
        const otherNodes = mindmapCalls.filter((c) => c !== rootCall);

        for (const node of otherNodes) {
          const cleanText = cleanMermaidNodeLabel(node.args.text || 'Cabang', 'Cabang');
          const isDetail = node.args.style === 'DETAIL';
          rawMermaid += `${isDetail ? '      ' : '    '}${cleanText}\n`;
        }
        const mermaidCode = sanitizeMermaidCode(rawMermaid, rootTitle);
        mindmapCalls.length = 0;

        mindmapActions.push({
          id: `action_mermaid_mindmap_${Date.now()}`,
          type: 'RENDER_HTML',
          payload: {
            html: '<div>MERMAID</div>',
            x: centerX,
            y: centerY,
            width: 760,
            height: 580,
            componentType: 'MERMAID_DIAGRAM',
            config: {
              title: `Peta Konsep ${rootTitle}`,
              code: mermaidCode,
            },
          },
          status: 'PENDING',
        });
      }

      // ── Freeform connect_nodes (non-mindmap) ───────────────────────────────
      connectCalls.forEach((call, idx) => {
        pathActions.push({
          id: `action_conn_free_${Date.now()}_${idx}`,
          type: 'DRAW_PATH',
          payload: {
            fromNodeText: call.args.fromNodeText,
            toNodeText: call.args.toNodeText,
            fromX: call.args.fromX,
            fromY: call.args.fromY,
            toX: call.args.toX,
            toY: call.args.toY,
            direction: call.args.direction,
            lineStyle: call.args.lineStyle || 'ARROW_STRAIGHT',
            strokeColor: call.args.strokeColor || '#1550aa',
            isArrow: call.args.isArrow !== false,
          },
          status: 'PENDING',
        });
      });

      return { paths: pathActions, mindmap: mindmapActions };
    },

    get correctedCount() {
      return errors.length;
    },
  };
};
