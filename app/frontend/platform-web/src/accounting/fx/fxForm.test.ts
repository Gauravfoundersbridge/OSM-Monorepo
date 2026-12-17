import { describe, expect, it } from 'vitest';
import {
  allocateOldest,
  formatFc,
  impliedRate,
  isRate,
  settlementPreview,
  shortRate,
  toPaise,
} from './fxForm';

describe('foreign currency helpers', () => {
  it('checks rates like the backend', () => {
    expect(isRate('83.25')).toBe(true);
    expect(isRate('83.12345678')).toBe(true);
    expect(isRate('83.123456789')).toBe(false);
    expect(isRate('0')).toBe(false);
    expect(isRate('')).toBe(false);
    expect(isRate('abc')).toBe(false);
  });

  it('converts exactly and formats foreign amounts', () => {
    expect(toPaise(100000, '83.25')).toBe(8325000);
    expect(toPaise(1234, '83.2512')).toBe(102732);
    expect(formatFc('USD', 100050)).toBe('$1,000.50');
    expect(formatFc('AED', -500)).toBe('-AED 5.00');
    expect(shortRate('83.25000000')).toBe('83.25');
    expect(shortRate('84.00000000')).toBe('84');
    expect(impliedRate(8410000, 100000)).toBe('84.1000');
  });
});

describe('foreign settlement preview', () => {
  const docs = [
    {
      id: 'a',
      no: 'INV-2',
      date: '2026-11-10',
      balancePaise: 4150000,
      fcBalancePaise: 50000,
      exchangeRate: '83',
    },
    {
      id: 'b',
      no: 'INV-1',
      date: '2026-11-03',
      balancePaise: 8325000,
      fcBalancePaise: 100000,
      exchangeRate: '83.25',
    },
  ];
  it('allocates oldest first and shows the gain or loss', () => {
    expect(allocateOldest(docs, 120000)).toEqual({ b: 100000, a: 20000 });
    const receipt = settlementPreview(docs, { b: 100000 }, 8410000, 'receipt');
    expect(receipt).toEqual({ carriedPaise: 8325000, gainPaise: 85000, allocatedMinor: 100000 });
    const payment = settlementPreview(docs, { a: 20000 }, 1700000, 'payment');
    expect(payment.carriedPaise).toBe(1660000);
    expect(payment.gainPaise).toBe(-40000);
  });
});
