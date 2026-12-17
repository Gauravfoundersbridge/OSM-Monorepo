import { describe, expect, it } from 'vitest';
import { blankOpeningRow, openingInput } from './openingForm';

describe('opening balance rows', () => {
  it('turns rows into lines with totals, dropping blank rows', () => {
    const rows = [
      { ...blankOpeningRow(), accountId: 'bank', debit: '2,50,000' },
      {
        ...blankOpeningRow(),
        accountId: 'ar',
        debit: '11800',
        partyId: 'acme',
        docNo: 'INV-1',
        docDate: '2026-03-18',
      },
      blankOpeningRow(),
      { ...blankOpeningRow(), accountId: 'capital', credit: '261800' },
    ];
    const r = openingInput(rows);
    expect(r.problems).toEqual([]);
    expect(r.debitPaise).toBe(26180000);
    expect(r.creditPaise).toBe(26180000);
    expect(r.lines[1]).toEqual({
      accountId: 'ar',
      debitPaise: 1180000,
      creditPaise: 0,
      partyId: 'acme',
      docNo: 'INV-1',
      docDate: '2026-03-18',
      dueDate: null,
      description: null,
    });
  });

  it('names the line of each problem', () => {
    const r = openingInput([
      { ...blankOpeningRow(), debit: '10' },
      { ...blankOpeningRow(), accountId: 'x', debit: '10', credit: '5' },
      { ...blankOpeningRow(), accountId: 'y', debit: 'abc' },
    ]);
    expect(r.problems).toEqual([
      'Line 1: choose the account',
      'Line 2: enter a debit or a credit, not both',
      'Line 3: amounts are rupees with up to 2 decimals',
    ]);
  });
});
