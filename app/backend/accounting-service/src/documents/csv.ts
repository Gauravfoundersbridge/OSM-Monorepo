import { parse } from 'papaparse';

export type CsvCell = string | number | boolean | null | undefined;

/** Characters that make a spreadsheet treat a cell as a formula (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  let text = value;
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * CSV that Excel opens correctly: UTF-8 with a byte-order mark (₹ and Indian names show
 * properly), CRLF line ends, quoted where needed, formula-looking text defused.
 */
export function toCsv(headers: string[], rows: CsvCell[][]): string {
  return '﻿' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Paise to a plain rupee number for spreadsheets (2 decimals). */
export function rupees(paise: number | null | undefined): number | null {
  return paise === null || paise === undefined ? null : Math.round(paise) / 100;
}

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 1_000_000;

/**
 * Reads an uploaded CSV with a header row. Headers are matched without case, spaces or
 * punctuation ("Display Name" = "display_name"). Returns rows keyed by those names.
 */
export function readCsv(text: string): { rows: Array<Record<string, string>>; problems: string[] } {
  const problems: string[] = [];
  if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES)
    return { rows: [], problems: ['The file is larger than 1 MB; split it into smaller files'] };
  const result = parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: headerKey,
  });
  // A file with one column has no comma to detect; papaparse then warns and uses ','.
  for (const e of result.errors.filter((x) => x.code !== 'UndetectableDelimiter').slice(0, 10))
    problems.push(`Row ${e.row !== undefined ? e.row + 2 : '?'}: ${e.message}`);
  if (result.data.length > MAX_IMPORT_ROWS)
    problems.push(`At most ${MAX_IMPORT_ROWS} rows per file; this one has ${result.data.length}`);
  // Extra cells beyond the header come as a list (`__parsed_extra`); they are reported above.
  const rows = result.data.map((r) =>
    Object.fromEntries(
      Object.entries(r)
        .filter(([, v]) => typeof v === 'string' || v === undefined || v === null)
        .map(([k, v]) => [k, ((v as string | null | undefined) ?? '').trim()]),
    ),
  );
  return { rows, problems };
}

export function headerKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}
