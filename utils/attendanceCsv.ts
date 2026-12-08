import { parseCsv, toCsv, restoreFormulaPrefix } from './csv';

export interface RosterStudent {
  id: string | number;
  nis?: string;
  name: string;
  status?: 'H' | 'I' | 'S' | 'A';
  note?: string;
}

const STATUS_LABEL: Record<string, string> = { H: 'Hadir', I: 'Izin', S: 'Sakit', A: 'Alpa' };

function parseStatus(raw: string | undefined): 'H' | 'I' | 'S' | 'A' {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'i' || v.startsWith('izin') || v.startsWith('permit')) return 'I';
  if (v === 's' || v.startsWith('sakit') || v.startsWith('sick')) return 'S';
  if (v === 'a' || v.startsWith('alpa') || v.startsWith('alfa') || v.startsWith('absen')) return 'A';
  return 'H';
}

/** Export roster as `NIS,Nama,Status` (all cells quoted, formula-neutralised). */
export function buildRosterCsv(students: RosterStudent[]): string {
  const rows: unknown[][] = [];
  for (const s of students) {
    if (!s || typeof s.name !== 'string') continue;
    rows.push([s.nis || '', s.name, STATUS_LABEL[s.status || 'H'] || 'Hadir']);
  }
  // Header stays unquoted/plain so other tools detect it
  return 'NIS,Nama,Status\n' + (rows.length ? toCsv(rows) : '');
}

/**
 * Import tolerant of: `NIS,Nama[,Status]`, header-less rows, and the legacy
 * `No,NIS,Nama Lengkap,Status,Keterangan` export layout.
 */
export function parseRoster(text: string, idPrefix = 'csv'): RosterStudent[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  let nisIdx = 0, nameIdx = 1, statusIdx = 2;
  let start = 0;
  const header = rows[0].map(c => c.trim().toLowerCase());
  const headerNameIdx = header.findIndex(c => c.startsWith('nama') || c === 'name');
  if (headerNameIdx >= 0) {
    start = 1;
    nameIdx = headerNameIdx;
    nisIdx = header.findIndex(c => c === 'nis' || c === 'nisn' || c === 'id');
    statusIdx = header.findIndex(c => c.startsWith('status') || c.startsWith('kehadiran'));
  } else if (header.some(c => c === 'nis')) {
    start = 1;
  }

  const stamp = Date.now();
  const out: RosterStudent[] = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    let name = restoreFormulaPrefix((r[nameIdx] ?? '').trim());
    let nis = nisIdx >= 0 ? restoreFormulaPrefix((r[nisIdx] ?? '').trim()) : '';
    if (!name && r.length === 1) { name = restoreFormulaPrefix(r[0].trim()); nis = ''; }
    if (!name) continue;
    out.push({
      id: `${idPrefix}_${stamp}_${i}`,
      nis: nis || `${1000 + out.length + 1}`,
      name,
      status: statusIdx >= 0 ? parseStatus(r[statusIdx]) : 'H',
    });
  }
  return out;
}
