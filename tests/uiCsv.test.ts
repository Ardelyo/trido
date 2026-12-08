import { describe, it, expect } from 'vitest';
import { parseCsv, neutralizeFormula, restoreFormulaPrefix, toCsv } from '../utils/csv';
import { parseRoster, buildRosterCsv } from '../utils/attendanceCsv';

describe('csv', () => {
  it('parses quotes, escaped quotes, commas and CRLF', () => {
    const rows = parseCsv('a,"b,c","he said ""hi"""\r\n1,2,3\r\n');
    expect(rows).toEqual([['a', 'b,c', 'he said "hi"'], ['1', '2', '3']]);
  });

  it('handles embedded newlines, BOM and blank lines', () => {
    expect(parseCsv('﻿x,"l1\nl2"\n\n\ny,z')).toEqual([['x', 'l1\nl2'], ['y', 'z']]);
  });

  it('neutralises formula injection and round-trips', () => {
    for (const bad of ['=SUM(A1)', '+1', '-2', '@cmd']) {
      expect(neutralizeFormula(bad)).toBe(`'${bad}`);
      expect(restoreFormulaPrefix(neutralizeFormula(bad))).toBe(bad);
    }
    expect(neutralizeFormula('Budi')).toBe('Budi');
    expect(toCsv([['=1+1']])).toBe('"\'=1+1"\n');
  });
});

describe('attendance roster csv', () => {
  it('exports NIS,Nama,Status header', () => {
    const csv = buildRosterCsv([{ id: 1, nis: '1', name: 'Budi, S.', status: 'I' }]);
    expect(csv.split('\n')[0]).toBe('NIS,Nama,Status');
    expect(csv).toContain('"Budi, S."');
    expect(csv).toContain('"Izin"');
  });

  it('round-trips its own export', () => {
    const students = [
      { id: 1, nis: '1001', name: 'A "Q" B', status: 'S' as const },
      { id: 2, nis: '1002', name: '=cmd|x', status: 'H' as const },
      { id: 3, nis: '1003', status: 'A' as const } as any, // name undefined must not crash
    ];
    const parsed = parseRoster(buildRosterCsv(students));
    expect(parsed.map(s => s.name)).toEqual(['A "Q" B', '=cmd|x']);
    expect(parsed.map(s => s.status)).toEqual(['S', 'H']);
  });

  it('imports the legacy No,NIS,Nama Lengkap layout', () => {
    const parsed = parseRoster('No,NIS,Nama Lengkap,Status,Keterangan\n1,"1001","Budi","Hadir",""\n2,"1002","Siti","Sakit",""\n');
    expect(parsed.map(s => [s.nis, s.name, s.status])).toEqual([['1001', 'Budi', 'H'], ['1002', 'Siti', 'S']]);
  });

  it('imports headerless NIS,Nama', () => {
    const parsed = parseRoster('1001,Budi\n1002,Siti\n');
    expect(parsed.map(s => [s.nis, s.name, s.status])).toEqual([['1001', 'Budi', 'H'], ['1002', 'Siti', 'H']]);
  });
});
