import { DEFAULT_AI_PATH, probeDefaultAi, resolveAgentSetup } from './agentConfig';
import type { AmbientCommand } from '../hooks/ambientCommands';

/**
 * Layer 2: one quick model call turns a sentence the fixed phrases did not match into one
 * command. No tools, no loop, and nothing destructive: clearing stays a spoken phrase + "ya".
 */
export type Interpretation = AmbientCommand | { kind: 'content' } | { kind: 'ignore' };

const SIMPLE = ['close_screen', 'other', 'remove_marks', 'arrange', 'attendance', 'spin_wheel', 'calculator',
  'quiz', 'reset_viewport', 'add_page', 'content', 'ignore'];

const oneOf = <T extends string>(value: unknown, list: readonly T[]): T | null =>
  list.includes(value as T) ? (value as T) : null;
const target = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null);

export function parseInterpretation(text: string): Interpretation | null {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return null;
  let raw: any;
  try { raw = JSON.parse(json); } catch { return null; }
  const kind = String(raw?.kind ?? '');

  if (SIMPLE.includes(kind)) return { kind } as Interpretation;
  if (kind === 'stop') return { kind, mic: raw.mic === true };
  if (kind === 'mark') {
    const style = oneOf(raw.style, ['underline', 'circle', 'highlight'] as const);
    return style && { kind, style, target: target(raw.target) };
  }
  if (kind === 'move') {
    const direction = oneOf(raw.direction, ['left', 'right', 'up', 'down', 'center'] as const);
    return direction && { kind, direction, target: target(raw.target) };
  }
  if (kind === 'focus') return { kind, target: target(raw.target) };
  if (kind === 'open_screen') {
    const screen = oneOf(raw.screen, ['settings', 'export', 'guide', 'share', 'history'] as const);
    return screen && { kind, screen };
  }
  if (kind === 'assistant') return typeof raw.open === 'boolean' ? { kind, open: raw.open } : null;
  if (kind === 'density') return typeof raw.on === 'boolean' ? { kind, on: raw.on } : null;
  if (kind === 'page' || kind === 'lesson') {
    const dir = oneOf(raw.dir, ['next', 'prev'] as const);
    return dir && { kind, dir };
  }
  if (kind === 'zoom') {
    const dir = oneOf(raw.dir, ['in', 'out'] as const);
    return dir && { kind, dir };
  }
  if (kind === 'timer') {
    const seconds = Math.round(Number(raw.seconds));
    if (!(seconds >= 1 && seconds <= 36_000)) return null;
    return { kind, seconds, label: seconds % 60 ? `${seconds} detik` : `${seconds / 60} menit` };
  }
  return null;
}

const INSTRUCTIONS = `You turn one sentence a teacher said to a classroom smartboard (Indonesian or English) into exactly one JSON command. Answer with the JSON only, never with words, and never do the task yourself.
Commands:
{"kind":"mark","style":"underline|circle|highlight","target":"words or card name, or null for 'this'"}
{"kind":"remove_marks"} {"kind":"other"} (not that one, another match)
{"kind":"move","target":"card name or null","direction":"left|right|up|down|center"}
{"kind":"arrange"} {"kind":"focus","target":"card name or null"}
{"kind":"lesson","dir":"next|prev"} {"kind":"page","dir":"next|prev"} {"kind":"add_page"}
{"kind":"zoom","dir":"in|out"} {"kind":"reset_viewport"}
{"kind":"open_screen","screen":"settings|export|guide|share|history"} {"kind":"close_screen"}
{"kind":"assistant","open":true} {"kind":"density","on":true} (bigger text for the classroom)
{"kind":"timer","seconds":300} {"kind":"attendance"} {"kind":"spin_wheel"} {"kind":"calculator"} {"kind":"quiz"}
{"kind":"stop","mic":false} (stop the assistant; mic true to stop listening)
{"kind":"content"} when the teacher wants material made, explained, changed or searched.
{"kind":"ignore"} when it is classroom talk not meant as a request.`;

export async function interpretCommand(sentence: string, cardTitles: string[]): Promise<Interpretation | null> {
  await probeDefaultAi();
  const setup = resolveAgentSetup();
  // With no AI the Asisten is the place that says what is missing; "not understood" would mislead.
  if (!setup) return { kind: 'content' };
  const url = setup.isDefault ? `${DEFAULT_AI_PATH}/chat/completions` : `${setup.router}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(setup.key ? { Authorization: `Bearer ${setup.key}` } : {}),
      // Claude refuses a call from a page unless it is told so.
      ...(/\/\/api\.anthropic\.com/.test(url) ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      ...(setup.model ? { model: setup.model } : {}),
      temperature: 0,
      messages: [
        { role: 'system', content: INSTRUCTIONS },
        { role: 'user', content: `Cards on the board: ${JSON.stringify(cardTitles.slice(0, 20))}\nSentence: ${JSON.stringify(sentence.slice(0, 300))}` },
      ],
    }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return parseInterpretation(String(data?.choices?.[0]?.message?.content ?? ''));
}
