import { paiseToInput, parseRupees } from '../../shared/format';
import { OpeningLine, OpeningLineInput } from './openingApi';

/** One editable row of an opening-balance draft. */
export interface OpeningRow {
  key: number;
  accountId: string;
  debit: string;
  credit: string;
  partyId: string;
  docNo: string;
  docDate: string;
  dueDate: string;
  description: string;
}

let nextKey = 1;
export function blankOpeningRow(): OpeningRow {
  return {
    key: nextKey++,
    accountId: '',
    debit: '',
    credit: '',
    partyId: '',
    docNo: '',
    docDate: '',
    dueDate: '',
    description: '',
  };
}

export function rowsFrom(lines: OpeningLine[]): OpeningRow[] {
  return lines.map((l) => ({
    key: nextKey++,
    accountId: l.accountId,
    debit: paiseToInput(l.debitPaise),
    credit: paiseToInput(l.creditPaise),
    partyId: l.partyId ?? '',
    docNo: l.docNo ?? '',
    docDate: l.docDate ?? '',
    dueDate: l.dueDate ?? '',
    description: l.description ?? '',
  }));
}

/** Rows → API lines, the totals and the problems to show (blank rows are dropped). */
export function openingInput(rows: OpeningRow[]): {
  lines: OpeningLineInput[];
  debitPaise: number;
  creditPaise: number;
  problems: string[];
} {
  const problems: string[] = [];
  const lines: OpeningLineInput[] = [];
  let debit = 0;
  let credit = 0;
  rows.forEach((r, i) => {
    const blank = !r.accountId && !r.debit.trim() && !r.credit.trim() && !r.partyId;
    if (blank) return;
    const d = parseRupees(r.debit);
    const c = parseRupees(r.credit);
    const n = i + 1;
    if (!r.accountId) problems.push(`Line ${n}: choose the account`);
    if (d === null || c === null) {
      problems.push(`Line ${n}: amounts are rupees with up to 2 decimals`);
      return;
    }
    if (d > 0 === c > 0) problems.push(`Line ${n}: enter a debit or a credit, not both`);
    debit += d;
    credit += c;
    lines.push({
      accountId: r.accountId,
      debitPaise: d,
      creditPaise: c,
      partyId: r.partyId || null,
      docNo: r.docNo.trim() || null,
      docDate: r.docDate || null,
      dueDate: r.dueDate || null,
      description: r.description.trim() || null,
    });
  });
  return { lines, debitPaise: debit, creditPaise: credit, problems };
}

export const SOURCE_LABELS = { manual: 'Typed in', csv: 'CSV file', tally: 'Tally' } as const;
