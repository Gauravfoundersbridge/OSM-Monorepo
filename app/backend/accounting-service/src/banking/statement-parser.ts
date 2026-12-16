import { createHash } from 'node:crypto';
import { parse } from 'papaparse';
import { CsvMapping, StatementParser } from './banking.entities';

/**
 * Bank statement CSV → lines (Spec 3 §7 "Statement imports"). Pure: no database.
 *  - `generic`: the user maps the bank's column headers once (saved on the bank account);
 *  - `hdfc`, `icici`: the banks' net-banking CSV layouts, recognised by their headers.
 * The header row is found by itself (banks put account details above the table); footer
 * lines without a date are skipped. Amounts accept Indian grouping (1,23,456.78), "Cr"/"Dr"
 * and brackets. Every line gets a fingerprint; re-importing the same statement adds nothing.
 */

type Field =
  | 'date'
  | 'valueDate'
  | 'narration'
  | 'reference'
  | 'debit'
  | 'credit'
  | 'amount'
  | 'drCr'
  | 'balance';

interface Layout {
  columns: Partial<Record<Field, string[]>>;
  dateFormat: string;
}

/** Published net-banking CSV layouts (header spellings vary between downloads). */
export const PRESETS: Record<Exclude<StatementParser, 'generic'>, Layout> = {
  hdfc: {
    dateFormat: 'dd/mm/yy',
    columns: {
      date: ['Date', 'Txn Date', 'Transaction Date'],
      narration: ['Narration', 'Description'],
      valueDate: ['Value Dat', 'Value Dt', 'Value Date'],
      reference: ['Chq./Ref.No.', 'Chq/Ref Number', 'Chq./Ref. No.', 'Ref No'],
      debit: ['Withdrawal Amt.', 'Withdrawal Amount', 'Debit Amount', 'Debit'],
      credit: ['Deposit Amt.', 'Deposit Amount', 'Credit Amount', 'Credit'],
      balance: ['Closing Balance', 'Balance'],
    },
  },
  icici: {
    dateFormat: 'dd/mm/yyyy',
    columns: {
      date: ['Transaction Date', 'Txn Date', 'Tran Date', 'Date'],
      valueDate: ['Value Date'],
      narration: ['Transaction Remarks', 'Remarks', 'Description', 'Particulars'],
      reference: ['Cheque Number', 'Chq No', 'Ref No./Cheque No.', 'Cheque No'],
      debit: ['Withdrawal Amount (INR )', 'Withdrawal Amount (INR)', 'Withdrawal Amount', 'Debit'],
      credit: ['Deposit Amount (INR )', 'Deposit Amount (INR)', 'Deposit Amount', 'Credit'],
      balance: ['Balance (INR )', 'Balance (INR)', 'Balance'],
    },
  },
};

export interface ParsedLine {
  /** Line number in the file (1 = first line). */
  rowNo: number;
  txnDate: string;
  valueDate: string | null;
  narration: string;
  reference: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number | null;
  fingerprint: string;
}

export interface ParseResult {
  headers: string[];
  /** Line number of the header row (1-based), 0 when not found. */
  headerRow: number;
  lines: ParsedLine[];
  /** Lines that were not transactions (blank, footer, totals). */
  skipped: number;
  /** Real problems: a line that looks like a transaction but cannot be read. */
  problems: string[];
  /** Balance column does not follow from the amounts (a line may be missing). */
  warnings: string[];
  from: string | null;
  to: string | null;
  /** Balance after the last line in date order, when the file has a balance column. */
  closingBalancePaise: number | null;
}

const norm = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

function layoutFor(parser: StatementParser, mapping: CsvMapping | null): Layout | string {
  if (parser !== 'generic') return PRESETS[parser];
  if (!mapping) return "Map the columns of this bank's file first (date, narration, amounts)";
  const columns: Layout['columns'] = {};
  for (const field of [
    'date',
    'valueDate',
    'narration',
    'reference',
    'debit',
    'credit',
    'amount',
    'drCr',
    'balance',
  ] as const) {
    const header = mapping[field];
    if (header) columns[field] = [header];
  }
  return { columns, dateFormat: mapping.dateFormat ?? 'dd/mm/yyyy' };
}

/** Finds the header row and which column holds each field. */
function findHeader(
  rows: string[][],
  layout: Layout,
): { row: number; index: Partial<Record<Field, number>> } | null {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const cells = rows[r].map(norm);
    const index: Partial<Record<Field, number>> = {};
    for (const [field, names] of Object.entries(layout.columns) as [Field, string[]][]) {
      for (const name of names) {
        const at = cells.indexOf(norm(name));
        if (at >= 0) {
          index[field] = at;
          break;
        }
      }
    }
    const amounts =
      (index.debit !== undefined && index.credit !== undefined) || index.amount !== undefined;
    if (index.date !== undefined && index.narration !== undefined && amounts)
      return { row: r, index };
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date in the given format (separators /, -, . or space are all accepted) → YYYY-MM-DD. */
export function parseDate(text: string, format: string): string | null {
  const value = text.trim();
  if (!value) return null;
  const parts = value.split(/[/\-. ]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const order = format.toLowerCase().split(/[/\-. ]+/);
  let day = 0;
  let month = 0;
  let year = 0;
  for (let i = 0; i < 3; i++) {
    const token = order[i] ?? '';
    const part = parts[i];
    if (token.startsWith('d')) day = Number(part);
    else if (token === 'mmm') month = MONTHS.indexOf(part.slice(0, 3).toLowerCase()) + 1;
    else if (token.startsWith('m')) {
      month = /^\d+$/.test(part)
        ? Number(part)
        : MONTHS.indexOf(part.slice(0, 3).toLowerCase()) + 1;
    } else if (token.startsWith('y')) year = Number(part.slice(0, 4));
  }
  if (!/^\d+$/.test(String(year)) || !year) return null;
  if (year < 100) year += 2000;
  if (!Number.isInteger(day) || !Number.isInteger(month)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    month < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date.toISOString().slice(0, 10);
}

/**
 * "1,23,456.78", "₹ 500", "(250.00)", "1,000.00 Cr", "-" → paise (signed). Empty → 0.
 * Returns null when the text is not a rupee amount.
 */
export function parseAmount(text: string | undefined): number | null {
  let value = (text ?? '').trim();
  if (!value || value === '-' || value === '--') return 0;
  let sign = 1;
  if (/^\(.*\)$/.test(value)) {
    sign = -1;
    value = value.slice(1, -1);
  }
  const suffix = /\s*(cr|dr)\.?$/i.exec(value);
  if (suffix) {
    if (suffix[1].toLowerCase() === 'dr') sign = -sign;
    value = value.slice(0, suffix.index);
  }
  value = value.replace(/₹|inr|rs\.?|,|\s/gi, '');
  if (value.startsWith('-')) {
    sign = -sign;
    value = value.slice(1);
  } else if (value.startsWith('+')) value = value.slice(1);
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [rupees, fraction = ''] = value.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? sign * paise : null;
}

const narrationKey = (narration: string) => narration.toLowerCase().replace(/\s+/g, ' ').trim();

/** Same date, amount, reference and balance (or narration when there is no balance). */
export function fingerprintBase(line: Omit<ParsedLine, 'fingerprint' | 'rowNo'>): string {
  return [
    line.txnDate,
    line.debitPaise,
    line.creditPaise,
    (line.reference ?? '').toLowerCase().trim(),
    line.balancePaise ?? '',
    line.balancePaise === null ? narrationKey(line.narration) : '',
  ].join('|');
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

export function parseStatement(
  csv: string,
  parser: StatementParser,
  mapping: CsvMapping | null,
): ParseResult {
  const empty: ParseResult = {
    headers: [],
    headerRow: 0,
    lines: [],
    skipped: 0,
    problems: [],
    warnings: [],
    from: null,
    to: null,
    closingBalancePaise: null,
  };
  const layout = layoutFor(parser, mapping);
  if (typeof layout === 'string') return { ...empty, problems: [layout] };
  const parsed = parse<string[]>(csv.replace(/^\uFEFF/, ''), { skipEmptyLines: false });
  const rows = parsed.data.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : []));
  const header = findHeader(rows, layout);
  if (!header) {
    const names = (field: Field) => (layout.columns[field] ?? []).join(' / ') || '—';
    return {
      ...empty,
      problems: [
        `Could not find the column headers. Expected columns like: date (${names('date')}), narration (${names('narration')}), withdrawals (${names('debit')}) and deposits (${names('credit')})${parser === 'generic' ? '' : ' — or use "Other bank" and map the columns'}`,
      ],
    };
  }
  const { index } = header;
  const cell = (row: string[], field: Field) =>
    index[field] === undefined ? '' : (row[index[field]!] ?? '').trim();

  const lines: ParsedLine[] = [];
  const problems: string[] = [];
  let skipped = 0;
  const seen = new Map<string, number>();
  for (let r = header.row + 1; r < rows.length; r++) {
    const row = rows[r];
    const rowNo = r + 1;
    if (!row.some((c) => c.trim())) {
      skipped++;
      continue;
    }
    const txnDate = parseDate(cell(row, 'date'), layout.dateFormat);
    let debit = 0;
    let credit = 0;
    let amountProblem = false;
    if (index.amount !== undefined) {
      const amount = parseAmount(cell(row, 'amount'));
      if (amount === null) amountProblem = true;
      else {
        const drCr = cell(row, 'drCr').toLowerCase();
        const isDebit = drCr ? drCr.startsWith('d') : amount < 0;
        if (isDebit) debit = Math.abs(amount);
        else credit = Math.abs(amount);
      }
    } else {
      const d = parseAmount(cell(row, 'debit'));
      const c = parseAmount(cell(row, 'credit'));
      if (d === null || c === null) amountProblem = true;
      else {
        debit = Math.abs(d);
        credit = Math.abs(c);
      }
    }
    if (!txnDate) {
      // Footer, totals or a note: no date. A row with an amount but a bad date is a problem.
      if (!amountProblem && (debit || credit) && cell(row, 'date'))
        problems.push(`Line ${rowNo}: date "${cell(row, 'date')}" is not ${layout.dateFormat}`);
      else skipped++;
      continue;
    }
    if (amountProblem) {
      problems.push(`Line ${rowNo}: amount is not a number`);
      continue;
    }
    if (debit && credit) {
      problems.push(`Line ${rowNo}: has both a withdrawal and a deposit`);
      continue;
    }
    if (!debit && !credit) {
      skipped++;
      continue;
    }
    const balance = index.balance !== undefined ? parseAmount(cell(row, 'balance')) : null;
    const valueDate =
      index.valueDate !== undefined ? parseDate(cell(row, 'valueDate'), layout.dateFormat) : null;
    const reference = cell(row, 'reference').replace(/^0+$/, '') || null;
    const line = {
      txnDate,
      valueDate,
      narration: cell(row, 'narration').replace(/\s+/g, ' ').slice(0, 2000),
      reference: reference ? reference.slice(0, 64) : null,
      debitPaise: debit,
      creditPaise: credit,
      balancePaise: index.balance !== undefined && cell(row, 'balance') ? balance : null,
    };
    // Two identical lines in one file are both real (the same charge twice): number them.
    const base = fingerprintBase(line);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    lines.push({ ...line, rowNo, fingerprint: sha(`${base}#${n}`) });
  }

  const dates = lines.map((l) => l.txnDate).sort();
  return {
    headers: rows[header.row],
    headerRow: header.row + 1,
    lines,
    skipped,
    problems,
    ...balanceCheck(lines),
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
  };
}

/**
 * Balance column check: each balance = previous balance + deposit − withdrawal. Statements may
 * list newest first, so the order with fewer breaks is used. Breaks are warnings (a missing
 * line), not errors.
 */
function balanceCheck(lines: ParsedLine[]): {
  warnings: string[];
  closingBalancePaise: number | null;
} {
  const withBalance = lines.filter((l) => l.balancePaise !== null);
  if (withBalance.length !== lines.length || !lines.length)
    return { warnings: [], closingBalancePaise: null };
  const breaks = (ordered: ParsedLine[]) => {
    const out: ParsedLine[] = [];
    for (let i = 1; i < ordered.length; i++) {
      const expected =
        ordered[i - 1].balancePaise! + ordered[i].creditPaise - ordered[i].debitPaise;
      if (expected !== ordered[i].balancePaise) out.push(ordered[i]);
    }
    return out;
  };
  const forward = breaks(lines);
  const reversed = [...lines].reverse();
  const backward = breaks(reversed);
  const useForward = forward.length <= backward.length;
  const ordered = useForward ? lines : reversed;
  const found = useForward ? forward : backward;
  return {
    warnings: found
      .slice(0, 20)
      .map(
        (l) =>
          `Line ${l.rowNo}: the balance does not follow from the line before — a line may be missing from the file`,
      ),
    closingBalancePaise: ordered[ordered.length - 1].balancePaise,
  };
}
