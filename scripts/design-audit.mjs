// Measures how far the interface is from Trido's design rules, so progress is a number.
// `node scripts/design-audit.mjs` prints the counts; `--write` saves them as the new baseline
// (design/audit-baseline.json). tests/designAudit.test.ts fails when any count goes UP.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SKIP = new Set(['node_modules', 'dist', 'tests', 'tools', 'electron', 'reports', 'research_notes', 'docs', 'api', 'server', 'scripts', '.git', 'public']);

function files(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) files(full, out);
    else if (/\.tsx$/.test(name)) out.push(full);
  }
  return out;
}

/** Each metric: a regex, and an optional filter on the match. Counts are over every .tsx file. */
export const METRICS = {
  hexLiterals: { re: /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])/g, why: 'colour written as hex in a component (use a token)' },
  defaultBlue: { re: /#2563eb|37,\s*99,\s*235/gi, why: 'the shadcn default blue instead of trido' },
  slate: { re: /\bslate-\d{2,3}\b/g, why: 'slate-* instead of the ink-derived neutral' },
  arbitraryText: { re: /\btext-\[[\d.]+(px|rem|em)\]/g, why: 'a font size outside the type scale' },
  textUnder12: {
    re: /\btext-\[([\d.]+)(px|rem)\]/g,
    keep: (m) => (m[2] === 'px' ? Number(m[1]) : Number(m[1]) * 16) < 12,
    why: 'text smaller than 12 px',
  },
  rawButtons: { re: /<button\b/g, why: 'a hand-built <button> (use the Button component)' },
  fontBlack: { re: /\bfont-black\b/g, why: 'font-black, an "AI template" mark' },
  uppercase: { re: /\buppercase\b/g, why: 'uppercase labels' },
  wideTracking: { re: /\btracking-(widest|wider)\b/g, why: 'wide letter-spacing' },
  backdropBlur: { re: /\bbackdrop-blur/g, why: 'glass blur' },
  animations: { re: /\banimate-(pulse|bounce|ping|spin)\b/g, why: 'continuous animation' },
  sparkles: { re: /\bSparkles\b/g, why: 'the Sparkles icon' },
  rawShadows: { re: /\bshadow-\[/g, why: 'a shadow that is not float or lift' },
  arbitraryRadius: { re: /\brounded-\[/g, why: 'a radius outside control, surface and sheet' },
  scaleHack: { re: /\bscale-\[0\.[0-9]+\]/g, why: 'a scale hack to shrink a control' },
};

/**
 * Count every metric over the interface source.
 *
 * :param root: The repository root.
 * :return: { counts, perFile } where perFile lists the files with the most hits per metric.
 */
export function audit(root = ROOT) {
  const counts = Object.fromEntries(Object.keys(METRICS).map((k) => [k, 0]));
  const perFile = Object.fromEntries(Object.keys(METRICS).map((k) => [k, {}]));
  for (const file of files(root)) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file).split(sep).join('/');
    for (const [name, m] of Object.entries(METRICS)) {
      let n = 0;
      for (const match of text.matchAll(m.re)) if (!m.keep || m.keep(match)) n++;
      if (n) { counts[name] += n; perFile[name][rel] = n; }
    }
  }
  return { counts, perFile };
}

const BASELINE = join(ROOT, 'design', 'audit-baseline.json');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { counts, perFile } = audit();
  if (process.argv.includes('--write')) {
    writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`, 'utf8');
    console.log(`Baseline written to ${relative(ROOT, BASELINE)}`);
  }
  let before = {};
  try { before = JSON.parse(readFileSync(BASELINE, 'utf8')); } catch { /* none yet */ }
  console.log('metric'.padEnd(18), 'now'.padStart(6), 'baseline'.padStart(9), '  meaning');
  for (const [k, v] of Object.entries(counts)) console.log(k.padEnd(18), String(v).padStart(6), String(before[k] ?? '-').padStart(9), ' ', METRICS[k].why);
  if (process.argv.includes('--files')) {
    for (const k of Object.keys(METRICS)) {
      const top = Object.entries(perFile[k]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, n]) => `${f} (${n})`).join(', ');
      if (top) console.log(`\n${k}: ${top}`);
    }
  }
}
