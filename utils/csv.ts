/** Minimal RFC 4180-ish CSV helpers (quoted fields, escaped quotes, CRLF, embedded newlines). */

/** Parse CSV text into rows of cells. Strips a UTF-8 BOM and skips fully empty lines. */
export function parseCsv(input: string): string[][] {
  const text = (input || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;

  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => {
    endCell();
    if (row.some(c => c.trim() !== '')) rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') { inQuotes = true; i++; continue; }
    if (ch === ',') { endCell(); i++; continue; }
    if (ch === '\r') { if (text[i + 1] === '\n') i++; endRow(); i++; continue; }
    if (ch === '\n') { endRow(); i++; continue; }
    cell += ch;
    i++;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** Prefix cells that spreadsheets would interpret as formulas (CSV/formula injection). */
export function neutralizeFormula(value: unknown): string {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** Inverse of neutralizeFormula for round-tripping our own exports. */
export function restoreFormulaPrefix(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** Quote + escape a single cell (always quoted; formula-neutralised). */
export function csvCell(value: unknown): string {
  return `"${neutralizeFormula(value).replace(/"/g, '""')}"`;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';
}
