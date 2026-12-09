import { checkGstin, gstinCheckChar } from './gstin';
import { financialYearOf, financialYearRange, quarterOf, roundToRupee } from './rules/effective';

describe('GSTIN', () => {
  it('accepts a valid GSTIN and reads state and PAN from it', () => {
    expect(checkGstin(' 27aapfu0939f1zv ')).toMatchObject({
      gstin: '27AAPFU0939F1ZV',
      valid: true,
      stateCode: '27',
      stateName: 'Maharashtra',
      pan: 'AAPFU0939F',
    });
  });

  it('catches a typo through the check character', () => {
    const check = checkGstin('27AAPFU0939F1ZW');
    expect(check.valid).toBe(false);
    expect(check.problems[0]).toMatch(/check character/i);
  });

  it('rejects bad format, unknown state and a PAN that is not the entity’s', () => {
    expect(checkGstin('27AAPFU0939F').valid).toBe(false);
    const fake = '98AAPFU0939F1Z';
    expect(checkGstin(fake + gstinCheckChar(fake)).problems).toEqual([
      '98 is not a GST state code',
    ]);
    expect(checkGstin('27AAPFU0939F1ZV', 'AAACG1234K').problems[0]).toMatch(/PAN AAPFU0939F/);
  });
});

describe('dates and rounding helpers', () => {
  it('knows the financial year and TDS quarter', () => {
    expect(financialYearOf('2027-03-31')).toBe('2026-27');
    expect(financialYearOf('2026-04-01')).toBe('2026-27');
    expect(financialYearRange('2026-12-09')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(['2026-04-01', '2026-09-30', '2026-10-01', '2027-03-31'].map(quarterOf)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it('rounds to the nearest rupee, half away from zero', () => {
    expect([roundToRupee(14950), roundToRupee(14949), roundToRupee(-50)]).toEqual([
      15000, 14900, -100,
    ]);
  });
});
