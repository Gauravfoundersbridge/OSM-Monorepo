import { describe, expect, it } from 'vitest';
import { blankRow, checkLines, LineRow, rowsFrom } from './journalLines';

const row = (accountId: string, debit = '', credit = ''): LineRow => ({
  ...blankRow(),
  accountId,
  debit,
  credit,
});

describe('journal grid checks', () => {
  it('totals typed rupees in paise and drops blank rows', () => {
    const check = checkLines([row('rent', '50,000'), row('bank', '', '50000'), blankRow()]);
    expect(check).toMatchObject({
      debitPaise: 5000000,
      creditPaise: 5000000,
      differencePaise: 0,
      balanced: true,
      problems: [],
    });
    expect(check.lines).toEqual([
      { accountId: 'rent', debitPaise: 5000000, creditPaise: 0 },
      { accountId: 'bank', debitPaise: 0, creditPaise: 5000000 },
    ]);
  });

  it('reports the difference and row problems', () => {
    const check = checkLines([
      row('rent', '10'),
      row('bank', '', '9.99'),
      row('', '1'),
      row('x', '1', '1'),
      row('y', '1.234'),
    ]);
    expect(check.differencePaise).toBe(1 + 100); // row 4 has both sides, so it nets to 0
    expect(check.balanced).toBe(false);
    expect(check.problems).toEqual([
      'Row 3: choose an account',
      'Row 4: enter either a debit or a credit, not both',
      'Row 5: amounts must be rupees with up to 2 decimals',
    ]);
  });

  it('needs two lines and amounts, except in templates', () => {
    expect(checkLines([row('rent', '5')]).problems).toContain('A journal needs at least two lines');
    expect(checkLines([row('a'), row('b')]).problems).toEqual([
      'Row 1: enter a debit or a credit amount',
      'Row 2: enter a debit or a credit amount',
    ]);
    expect(checkLines([row('a'), row('b')], { allowZero: true }).problems).toEqual([]);
  });

  it('loads saved lines back into the grid', () => {
    const rows = rowsFrom([
      { accountId: 'a', debitPaise: 125050, creditPaise: 0, description: 'x' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      accountId: 'a',
      debit: '1250.50',
      credit: '',
      description: 'x',
    });
  });
});
