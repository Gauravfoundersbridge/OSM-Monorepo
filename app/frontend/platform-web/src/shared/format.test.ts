import { describe, expect, it } from 'vitest';
import {
  fiscalYearOf,
  formatAmount,
  formatAmountOrBlank,
  formatDate,
  monthOf,
  paiseToInput,
  parseRupees,
} from './format';

describe('money', () => {
  it('formats paise in Indian grouping', () => {
    expect(formatAmount(12345678)).toBe('1,23,456.78');
    expect(formatAmount(-500)).toBe('-5.00');
    expect(formatAmountOrBlank(0)).toBe('');
  });

  it('parses what people type into paise', () => {
    expect(parseRupees('1,250.50')).toBe(125050);
    expect(parseRupees(' ₹ 2,00,000 ')).toBe(20000000);
    expect(parseRupees('0.5')).toBe(50);
    expect(parseRupees('')).toBe(0);
    expect(parseRupees('12.345')).toBeNull();
    expect(parseRupees('-5')).toBeNull();
    expect(parseRupees('abc')).toBeNull();
  });

  it('turns paise back into editable text', () => {
    expect(paiseToInput(125050)).toBe('1250.50');
    expect(paiseToInput(20000000)).toBe('200000');
    expect(paiseToInput(5)).toBe('0.05');
    expect(paiseToInput(0)).toBe('');
  });
});

describe('dates', () => {
  it('formats dates the Indian way', () => {
    expect(formatDate('2026-12-09')).toBe('09 Dec 2026');
    expect(formatDate(null)).toBe('');
  });

  it('knows the April–March financial year and months', () => {
    expect(fiscalYearOf('2027-02-10')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(fiscalYearOf('2026-04-01')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(fiscalYearOf('2026-06-01', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(monthOf('2028-02-14')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
