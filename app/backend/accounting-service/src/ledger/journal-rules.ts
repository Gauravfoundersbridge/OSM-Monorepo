import { isPaise, sumPaise } from '../common/money';

/**
 * Pure validation of journal lines before they reach the database. The database checks
 * the same things again at commit (trigger), so these rules give a readable 422 instead
 * of a trigger error, and let the posting engine raise an exception instead of failing.
 */
export interface DraftLine {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
}

export interface LineTotals {
  debit: number;
  credit: number;
}

export type JournalProblem =
  | { code: 'journal.too_few_lines'; message: string }
  | { code: 'journal.line_amount'; message: string; line: number }
  | { code: 'journal.unbalanced'; message: string; totals: LineTotals }
  | { code: 'journal.zero'; message: string };

export function journalProblems(lines: readonly DraftLine[]): JournalProblem[] {
  const problems: JournalProblem[] = [];
  if (lines.length < 2)
    problems.push({ code: 'journal.too_few_lines', message: 'A journal needs at least two lines' });
  lines.forEach((line, index) => {
    const { debitPaise: d, creditPaise: c } = line;
    const valid = isPaise(d) && isPaise(c) && d >= 0 && c >= 0 && d > 0 !== c > 0;
    if (!valid)
      problems.push({
        code: 'journal.line_amount',
        line: index + 1,
        message: `Line ${index + 1} must have either a debit or a credit, as a positive whole number of paise`,
      });
  });
  if (problems.length) return problems;
  const totals = journalTotals(lines);
  if (totals.debit !== totals.credit)
    problems.push({
      code: 'journal.unbalanced',
      totals,
      message: `Debits ${totals.debit} and credits ${totals.credit} paise differ by ${totals.debit - totals.credit}`,
    });
  else if (totals.debit === 0) problems.push({ code: 'journal.zero', message: 'Journal is zero' });
  return problems;
}

export function journalTotals(lines: readonly DraftLine[]): LineTotals {
  return {
    debit: sumPaise(lines.map((l) => l.debitPaise)),
    credit: sumPaise(lines.map((l) => l.creditPaise)),
  };
}

/** Lines of the journal that undoes `lines`: debits become credits and the other way round. */
export function reversedLines<T extends DraftLine>(lines: readonly T[]): T[] {
  return lines.map((line) => ({
    ...line,
    debitPaise: line.creditPaise,
    creditPaise: line.debitPaise,
  }));
}

/**
 * Base-currency amount for a foreign-currency line. INR journals use rate 1. Rounding is
 * half away from zero per line; any base difference across lines is the caller's to post
 * to round-off (Phase 1 journals are INR, so this is exact).
 */
export function toBasePaise(paise: number, exchangeRate: string): number {
  const rate = Number(exchangeRate);
  if (!(rate > 0)) throw new RangeError('exchange rate must be positive');
  return Math.sign(paise) * Math.round(Math.abs(paise) * rate);
}
