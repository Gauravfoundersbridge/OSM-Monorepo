import { formatInr, sumPaise, toPaise } from '../common/money';
import { D2C_CHART_TEMPLATE } from './chart-template';
import { ACCOUNT_GROUP, normalBalance } from './entities/ledger.enums';
import { dayBefore, fiscalYearFor, fiscalYearKey } from './fiscal-calendar';
import { journalProblems, reversedLines, toBasePaise } from './journal-rules';
import { formatNumber } from './numbering.service';

describe('D2C chart template', () => {
  const codes = D2C_CHART_TEMPLATE.map((a) => a.code);
  const keys = D2C_CHART_TEMPLATE.map((a) => a.systemKey).filter(Boolean);

  it('has unique codes and system keys', () => {
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('lists every parent before its children, in the same account group', () => {
    D2C_CHART_TEMPLATE.forEach((account, index) => {
      if (!account.parent) return;
      const parentIndex = codes.indexOf(account.parent);
      expect(parentIndex).toBeGreaterThanOrEqual(0);
      expect(parentIndex).toBeLessThan(index);
      expect(ACCOUNT_GROUP[D2C_CHART_TEMPLATE[parentIndex].type]).toBe(ACCOUNT_GROUP[account.type]);
    });
  });

  it('carries the control accounts automatic postings need (Spec 3 §4)', () => {
    for (const key of [
      'marketplace_receivable.amazon',
      'marketplace_receivable.flipkart',
      'gateway_receivable.razorpay',
      'cod_receivable.delhivery',
      'grni',
      'freight_accrual',
      'customer_advances',
      'tcs_receivable_gst',
      'tds_receivable_194o',
      'input_gst.cgst',
      'output_gst.igst',
      'round_off',
      'fx_gain_loss',
      'fee_trueup',
      'marketplace_fee.commission',
      'inventory',
      'stock_in_transit',
    ])
      expect(keys).toContain(key);
  });

  it('gives every account a Schedule III line', () => {
    expect(
      D2C_CHART_TEMPLATE.every(
        (a) => a.schedule3.startsWith('BS.') || a.schedule3.startsWith('PL.'),
      ),
    ).toBe(true);
  });
});

describe('fiscal calendar', () => {
  it('builds an April-March year with 12 monthly periods', () => {
    const fy = fiscalYearFor('2027-02-14');
    expect(fy.name).toBe('FY 2026-27');
    expect(fy.start).toBe('2026-04-01');
    expect(fy.end).toBe('2027-03-31');
    expect(fy.periods).toHaveLength(12);
    expect(fy.periods[10]).toEqual({ name: '2027-02', start: '2027-02-01', end: '2027-02-28' });
  });

  it('handles leap years and calendar-year entities', () => {
    expect(fiscalYearFor('2028-02-10').periods[10].end).toBe('2028-02-29');
    const cy = fiscalYearFor('2026-12-09', 1);
    expect(cy).toMatchObject({ name: 'FY 2026', start: '2026-01-01', end: '2026-12-31' });
  });

  it('keys numbering by fiscal year', () => {
    expect(fiscalYearKey('2026-04-01')).toBe('26-27');
    expect(fiscalYearKey('2026-03-31')).toBe('25-26');
    expect(fiscalYearKey('2099-06-01')).toBe('99-00');
    expect(fiscalYearKey('2026-06-01', 1)).toBe('2026');
  });

  it('rejects impossible dates', () => {
    expect(() => fiscalYearFor('2026-02-30')).toThrow('not a real date');
    expect(() => fiscalYearFor('26-02-01')).toThrow('YYYY-MM-DD');
    expect(dayBefore('2026-03-01')).toBe('2026-02-28');
  });
});

describe('journal rules', () => {
  const line = (debitPaise: number, creditPaise: number) => ({
    accountId: 'a',
    debitPaise,
    creditPaise,
  });

  it('accepts a balanced journal', () => {
    expect(journalProblems([line(1000, 0), line(0, 600), line(0, 400)])).toEqual([]);
  });

  it('names the difference of an unbalanced journal', () => {
    expect(journalProblems([line(1000, 0), line(0, 999)])).toEqual([
      expect.objectContaining({ code: 'journal.unbalanced', totals: { debit: 1000, credit: 999 } }),
    ]);
  });

  it('rejects lines with both sides, no side, negatives, fractions and single lines', () => {
    expect(journalProblems([line(5, 5), line(0, 0)]).map((p) => p.code)).toEqual([
      'journal.line_amount',
      'journal.line_amount',
    ]);
    expect(journalProblems([line(-5, 0), line(0, 2.5)]).map((p) => p.code)).toEqual([
      'journal.line_amount',
      'journal.line_amount',
    ]);
    expect(journalProblems([line(5, 0)])[0].code).toBe('journal.too_few_lines');
  });

  it('reverses by swapping sides', () => {
    expect(reversedLines([line(700, 0), line(0, 700)])).toEqual([line(0, 700), line(700, 0)]);
  });

  it('converts to base currency per line', () => {
    expect(toBasePaise(1000, '1')).toBe(1000);
    expect(toBasePaise(1999, '83.12345678')).toBe(166164);
    expect(() => toBasePaise(1, '0')).toThrow();
  });
});

describe('money and numbering', () => {
  it('formats Indian digit grouping', () => {
    expect(formatInr(38421000)).toBe('3,84,210.00');
    expect(formatInr(-12345678905)).toBe('-12,34,56,789.05');
    expect(formatInr(5)).toBe('0.05');
  });

  it('refuses unsafe amounts', () => {
    expect(() => toPaise('9007199254740993')).toThrow(RangeError);
    expect(() => sumPaise([Number.MAX_SAFE_INTEGER, 1])).toThrow('overflow');
  });

  it('formats journal numbers per fiscal year', () => {
    expect(formatNumber({ prefix: 'JV', padding: 6, reset: 'fy' }, '26-27', 42)).toBe(
      'JV/26-27/000042',
    );
    expect(formatNumber({ prefix: 'OB', padding: 4, reset: 'never' }, 'all', 7)).toBe('OB0007');
  });

  it('knows which side each account group grows on', () => {
    expect(
      D2C_CHART_TEMPLATE.filter((a) => normalBalance(a.type) === 'credit').map((a) => a.code),
    ).toContain('2201');
    expect(normalBalance(D2C_CHART_TEMPLATE.find((a) => a.code === '6001')!.type)).toBe('debit');
  });
});
