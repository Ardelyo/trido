import type React from 'react';
import type { AgentAction, Point } from '../../types';

/** State of the AI turn currently being executed (one AI turn = one undoable transaction). */
export interface TxState {
  snapshot: { canvas: any; dom: Record<string, any> } | null;
  notes: string[];
  failures: string[];
  count: number;
  /** Ids already on the canvas when the turn started: anything else was created by this AI turn. */
  startIds: Set<string>;
  generation: number;
  sessionId: string | null;
  pageIndex: number;
}

/** Everything an action handler may use. Built once per action by useAgentProcessor. */
export interface AgentContext {
  canvas: any;
  fab: any;
  txRef: React.MutableRefObject<TxState | null>;
  execute: (x: number, y: number, label: string, taskFn: () => void | Promise<void>) => Promise<void>;
  animateCursorTo: (targetX: number, targetY: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  findTargetObject: (objectId?: string, textLabel?: string) => any;
  setCurrentAction: (action: string | null) => void;
  setClicking: (clicking: boolean) => void;
  setCursorPosition: (pos: Point) => void;
  updateDomElement: (id: string, state: any) => void;
  moveWidget: (id: string, geometry: any) => void;
  deleteWidget: (id: string) => void;
}

export type ActionHandler = (action: AgentAction, ctx: AgentContext) => Promise<void>;
