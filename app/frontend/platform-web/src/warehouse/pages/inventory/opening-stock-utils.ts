import type { OpeningLine } from '../../api/types';

/** Opening stock CSV columns. Cost is per unit, in rupees. */
export const OPENING_COLUMNS = [
  'sku_code',
  'bin_code',
  'qty',
  'unit_cost',
  'batch_no',
  'expires_on',
  'manufactured_on',
  'state',
] as const;

export const OPENING_CSV_TEMPLATE =
  `${OPENING_COLUMNS.join(',')}\r\n` +
  'SER-100,A-01-01-01,120,310,B2401,2027-06-30,2025-12-01,available\r\n' +
  'SNK-200,A-01-01-02,48,9.5,,,,available\r\n';

const STATES = ['available', 'received', 'qc_hold', 'damaged', 'returned'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

/** Small RFC 4180 reader: quoted fields, escaped quotes, CRLF/LF; header names lower-cased. */
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      record.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || record.length) {
    record.push(field);
    records.push(record);
  }
  const nonEmpty = records.filter((r) => r.some((x) => x.trim() !== ''));
  const headers = (nonEmpty.shift() ?? []).map((h) => h.trim().toLowerCase());
  const rows = nonEmpty.map((r) =>
    Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()])),
  );
  return { headers, rows };
}

/** "899.5" → "89950" (paise, no float rounding). */
function paise(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return String(BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2)));
}

/**
 * Checks an opening stock file in the browser (format only) and builds the request lines.
 * Unknown SKUs and bins are reported by the server's check.
 */
export function parseOpeningCsv(text: string): { lines: OpeningLine[]; errors: CsvRowError[] } {
  const { headers, rows } = parseCsv(text);
  const errors: CsvRowError[] = [];
  for (const required of ['sku_code', 'qty', 'unit_cost'])
    if (!headers.includes(required))
      errors.push({ row: 1, field: required, message: `missing column "${required}"` });
  for (const h of headers)
    if (h && !(OPENING_COLUMNS as readonly string[]).includes(h))
      errors.push({ row: 1, field: h, message: `unknown column "${h}" (see the template)` });
  if (!rows.length) errors.push({ row: 1, field: '', message: 'no data rows' });
  if (rows.length > 5000)
    errors.push({ row: 1, field: '', message: 'at most 5,000 rows per upload' });
  if (errors.length) return { lines: [], errors };

  const lines: OpeningLine[] = [];
  rows.forEach((r, index) => {
    const row = index + 2;
    const err = (field: string, message: string): void => void errors.push({ row, field, message });
    const skuCode = r.sku_code.toUpperCase();
    if (!/^[A-Z0-9-]{1,40}$/.test(skuCode)) err('sku_code', 'must be a SKU code (A-Z, 0-9, -)');
    const binCode = r.bin_code?.toUpperCase() || undefined;
    if (binCode && !/^[A-Z0-9-]{1,32}$/.test(binCode)) err('bin_code', 'must be a bin code');
    const qty = Number(r.qty);
    if (!/^[0-9]+(\.[0-9]+)?$/.test(r.qty) || !(qty > 0)) err('qty', 'must be more than 0');
    if (!/^[0-9]+(\.[0-9]{1,2})?$/.test(r.unit_cost))
      err('unit_cost', 'rupees with up to 2 decimals, e.g. 310 or 9.50');
    const batchNo = r.batch_no || undefined;
    if (batchNo && !/^[A-Za-z0-9/_-]{1,40}$/.test(batchNo))
      err('batch_no', 'letters, digits, / _ - only');
    for (const f of ['expires_on', 'manufactured_on'] as const)
      if (r[f] && !DATE.test(r[f])) err(f, 'use YYYY-MM-DD');
    const state = r.state?.toLowerCase() || undefined;
    if (state && !STATES.includes(state)) err('state', `one of ${STATES.join(', ')}`);
    if (errors.some((e) => e.row === row)) return;
    lines.push({
      skuCode,
      binCode,
      batchNo,
      expiresOn: r.expires_on || undefined,
      manufacturedOn: r.manufactured_on || undefined,
      state,
      qty,
      unitCostPaise: paise(r.unit_cost),
    });
  });
  return { lines, errors };
}

/** Server check errors arrive as "line 3: unknown SKU X; line 9: …"; line n is CSV row n+1. */
export function serverErrors(message: string): CsvRowError[] {
  return message.split('; ').map((part) => {
    const m = /^line (\d+): (.*)$/.exec(part);
    return m
      ? { row: Number(m[1]) + 1, field: '', message: m[2] }
      : { row: 0, field: '', message: part };
  });
}
