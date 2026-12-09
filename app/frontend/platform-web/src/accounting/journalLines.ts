import { paiseToInput, parseRupees } from '../shared/format';
import { LineInput } from './types';

/**
 * Editable journal lines as the Zoho-style grid holds them: amounts as typed text.
 * Pure functions so the grid's arithmetic and checks are unit-tested.
 */
export interface LineRow {
  key: string;
  accountId: string;
  debit: string;
  credit: string;
  description: string;
}

let counter = 0;
export function blankRow(): LineRow {
  counter += 1;
  return { key: `row-${counter}`, accountId: '', debit: '', credit: '', description: '' };
}

export function rowsFrom(
  lines: Array<Pick<LineInput, 'accountId' | 'debitPaise' | 'creditPaise' | 'description'>>,
): LineRow[] {
  const rows = lines.map((line) => ({
    ...blankRow(),
    accountId: line.accountId,
    debit: paiseToInput(line.debitPaise),
    credit: paiseToInput(line.creditPaise),
    description: line.description ?? '',
  }));
  while (rows.length < 2) rows.push(blankRow());
  return rows;
}

const isBlank = (row: LineRow) =>
  !row.accountId && !row.debit.trim() && !row.credit.trim() && !row.description.trim();

export interface LinesCheck {
  debitPaise: number;
  creditPaise: number;
  /** debit − credit; 0 when balanced. */
  differencePaise: number;
  balanced: boolean;
  /** Problems that block saving, with the 1-based row they refer to. */
  problems: string[];
  /** Lines ready for the API (blank rows dropped). */
  lines: LineInput[];
}

/**
 * Checks the grid. `allowZero` is for templates, whose amounts may be filled in later.
 * Balance is reported separately: a draft may be saved unbalanced, posting may not.
 */
export function checkLines(rows: LineRow[], { allowZero = false } = {}): LinesCheck {
  const problems: string[] = [];
  const lines: LineInput[] = [];
  let debitPaise = 0;
  let creditPaise = 0;
  rows.forEach((row, index) => {
    if (isBlank(row)) return;
    const n = index + 1;
    const debit = parseRupees(row.debit);
    const credit = parseRupees(row.credit);
    if (!row.accountId) problems.push(`Row ${n}: choose an account`);
    if (debit === null || credit === null) {
      problems.push(`Row ${n}: amounts must be rupees with up to 2 decimals`);
      return;
    }
    if (debit > 0 && credit > 0)
      problems.push(`Row ${n}: enter either a debit or a credit, not both`);
    if (debit === 0 && credit === 0 && !allowZero)
      problems.push(`Row ${n}: enter a debit or a credit amount`);
    debitPaise += debit;
    creditPaise += credit;
    lines.push({
      accountId: row.accountId,
      debitPaise: debit,
      creditPaise: credit,
      ...(row.description.trim() ? { description: row.description.trim() } : {}),
    });
  });
  if (lines.length < 2) problems.push('A journal needs at least two lines');
  const differencePaise = debitPaise - creditPaise;
  return {
    debitPaise,
    creditPaise,
    differencePaise,
    balanced: differencePaise === 0 && debitPaise > 0,
    problems,
    lines,
  };
}
