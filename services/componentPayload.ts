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
    // Size the card to its content: a three-line note should not be a 700px empty sheet.
    const isDoc = cType === 'DOCUMENT_PAGE';
    width = isDoc ? 640 : 520;
    const md = String(configObj.markdown || '');
    // Notes use 19px type (about 30px a line, 44 characters); documents 16px (28px, 70).
    const charsPerLine = isDoc ? 70 : 44;
    const linePx = isDoc ? 28 : 30;
    let lines = 0;
    for (const raw of md.split('\n')) {
      const line = raw.trim();
      if (!line) { lines += 0.4; continue; }
      if (/^#{1,3}\s/.test(line)) { lines += 2.4; continue; }
      if (/^\|?\s*:?-{3,}/.test(line)) continue; // table separator row
      if (/^\|/.test(line)) { lines += 1.5; continue; }
      if (/^>/.test(line)) { lines += 2.2 + Math.ceil(line.length / charsPerLine); continue; }
      lines += Math.max(1, Math.ceil(line.length / charsPerLine));
    }
    const sources = Array.isArray(configObj.sources) ? configObj.sources.length : 0;
    // A lesson card also carries a label row (phase and minutes, or the unverified mark).
    const labelRow = configObj.phaseLabel || configObj.unverified ? 56 : 0;
    const estimate = 110 + labelRow + lines * linePx + (sources ? 70 + sources * 28 : 0);
    height = Math.round(Math.min(isDoc ? 900 : 760, Math.max(isDoc ? 360 : 240, estimate)));
  } else if (cType === 'IMAGE_URL') {
    width = 520;
    const ratio = Number(configObj.height) > 0 && Number(configObj.width) > 0 ? Number(configObj.height) / Number(configObj.width) : 0.66;
    height = Math.round(Math.min(720, Math.max(260, (width - 24) * Math.min(1.4, ratio) + 96)));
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
    const key = name.toLowerCase();
    // An exact name wins over a name that merely contains it ("Ani" over "Ani Lestari").
    let idx = students.findIndex((s: any) => String(s?.name || '').trim().toLowerCase() === key);
    if (idx < 0) idx = students.findIndex((s: any) => String(s?.name || '').toLowerCase().includes(key));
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
    let idx = teams.findIndex((t: any) => teamKey && String(t?.name || '').trim().toLowerCase() === teamKey);
    if (idx < 0) idx = teams.findIndex((t: any) => teamKey && String(t?.name || '').toLowerCase().includes(teamKey));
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
