import { CALCULATOR_TEMPLATE, TIMER_TEMPLATE } from './componentTemplates';
import type { DomElementState } from '../types';

/** The payload of a RENDER_HTML action: one widget placed on the board. */
export interface RenderHtmlPayload {
  html: string;
  x: number;
  y: number;
  width: number;
  height: number;
  componentType: string;
  config: Record<string, any>;
}

/**
 * Build the RENDER_HTML payload for a widget, with the size each widget type needs.
 * Shared by the server-AI path (useGeminiBrain) and the open agentic web actions
 * (services/agenticBoard.ts), so both place widgets the same way.
 */
export function buildComponentPayload(
  componentType: string,
  config: Record<string, any> | undefined,
  pos: { x: number; y: number },
): RenderHtmlPayload {
  const configObj: Record<string, any> = config && typeof config === 'object' ? config : {};
  let cType = componentType;
  let html = `<div>${componentType}</div>`;
  let width = 450;
  let height = 400;

  if (cType === 'DOCUMENT_PAGE' || cType === 'MARKDOWN_NOTE') {
    width = 600; height = 700;
  } else if (cType === 'QUIZ_MULTIPLE_CHOICE') {
    width = 480; height = 520;
    if (Array.isArray(configObj.questions) && configObj.questions.length > 1) {
      cType = 'QUIZ_APP';
      width = 540; height = 620;
    }
  } else if (cType === 'QUIZ_TRUE_FALSE') {
    width = 440; height = 380;
  } else if (cType === 'QUIZ_APP') {
    width = 540; height = 620;
  } else if (cType === 'CALCULATOR') {
    html = CALCULATOR_TEMPLATE; width = 350; height = 500;
  } else if (cType === 'TIMER') {
    html = TIMER_TEMPLATE(configObj.seconds || 300); width = 300; height = 250;
  } else if (cType === 'ATTENDANCE' || cType === 'PRESENSI') {
    width = 440; height = 520;
  } else if (cType === 'TODOLIST') {
    width = 380; height = 480;
  } else if (cType === 'MARKMAP_MINDMAP' || cType === 'MERMAID_DIAGRAM') {
    width = 680; height = 540;
  } else if (cType === 'SPIN_WHEEL') {
    width = 440; height = 480;
  } else if (cType === 'SCOREBOARD') {
    width = 420; height = 380;
  } else if (cType === 'MATH_GRAPH') {
    width = 460; height = 440;
  } else if (cType === 'FLASHCARD') {
    width = 420; height = 320;
  } else if (cType === 'INTERACTIVE_APP' || cType === 'STEM_SIMULATION') {
    width = 800; height = 600;
  }

  return { html, x: pos.x, y: pos.y, width, height, componentType: cType, config: configObj };
}

/** Find the first widget of one of the given types on the current page. */
export function findWidget(
  doms: Record<string, DomElementState>,
  types: string[],
): [string, DomElementState] | undefined {
  return Object.entries(doms).find(([, el]) => types.includes(String(el.componentType || '')));
}

/**
 * Mark one student's attendance. Returns the action to enqueue: an edit of the existing
 * roster, or a new roster with that student.
 */
export function attendanceAction(
  doms: Record<string, DomElementState>,
  studentName: string,
  status: string,
  note?: string,
): { type: 'EDIT_HTML' | 'RENDER_HTML'; payload: any } {
  const entry = findWidget(doms, ['ATTENDANCE', 'PRESENSI']);
  const name = String(studentName || '').trim();
  if (entry) {
    const [id, el] = entry;
    const students = Array.isArray(el.config?.students) ? [...el.config.students] : [];
    const idx = students.findIndex((s: any) => String(s?.name || '').toLowerCase().includes(name.toLowerCase()));
    if (idx >= 0) {
      students[idx] = { ...students[idx], status, note };
    } else {
      students.push({ id: `std_${Date.now()}`, name, status, note });
    }
    return { type: 'EDIT_HTML', payload: { objectId: id, config: { ...el.config, students } } };
  }
  return {
    type: 'RENDER_HTML',
    payload: {
      html: '<div>Presensi</div>', x: 960, y: 540, width: 380, height: 480, componentType: 'ATTENDANCE',
      config: { title: 'Presensi Kelas', students: [{ id: `std_${Date.now()}`, name, status, note }] },
    },
  };
}

/**
 * Add points to a team on the scoreboard. Returns the action to enqueue: an edit of the
 * existing scoreboard, or a new scoreboard with that team.
 */
export function scoreAction(
  doms: Record<string, DomElementState>,
  teamName: string,
  deltaScore: number,
): { type: 'EDIT_HTML' | 'RENDER_HTML'; payload: any } {
  const entry = findWidget(doms, ['SCOREBOARD', 'PAPAN_SKOR']);
  const teamKey = String(teamName || '').toLowerCase().trim();
  const delta = Number(deltaScore) || 0;
  if (entry) {
    const [id, el] = entry;
    const teams = Array.isArray(el.config?.teams) ? [...el.config.teams] : [];
    const idx = teams.findIndex((t: any) => teamKey && String(t?.name || '').toLowerCase().includes(teamKey));
    if (idx >= 0) {
      teams[idx] = { ...teams[idx], score: (Number(teams[idx].score) || 0) + delta };
    } else if (teamKey) {
      teams.push({ name: String(teamName).trim(), score: Math.max(0, delta) });
    }
    return { type: 'EDIT_HTML', payload: { objectId: id, config: { ...el.config, teams } } };
  }
  return {
    type: 'RENDER_HTML',
    payload: {
      html: '<div>Skor</div>', x: 960, y: 540, width: 420, height: 380, componentType: 'SCOREBOARD',
      config: { title: 'Papan Skor Kelompok', teams: [{ name: String(teamName).trim(), score: Math.max(0, delta) }] },
    },
  };
}
