import { describe, expect, it } from 'vitest';
import {
  financialYearOf,
  financialYears,
  formatPercent,
  kindFromPan,
  parsePercent,
} from './taxLabels';

describe('tax helpers', () => {
  it('shows and reads percentages as basis points', () => {
    expect([formatPercent(1800), formatPercent(25), formatPercent(0), formatPercent(7.5)]).toEqual([
      '18%',
      '0.25%',
      '0%',
      '0.075%',
    ]);
    expect([
      parsePercent('18'),
      parsePercent('0.25'),
      parsePercent(' 18 % '),
      parsePercent('5.5'),
    ]).toEqual([1800, 25, 1800, 550]);
    expect([
      parsePercent(''),
      parsePercent('abc'),
      parsePercent('0.125'),
      parsePercent('101'),
    ]).toEqual([null, null, null, null]);
  });

  it('reads the deductee type from the PAN', () => {
    expect(
      ['ABCPR1234K', 'AAAHR1234K', 'AAACG1234K', 'AABFM1234C', 'AAATX1234Q', 'bad'].map(
        kindFromPan,
      ),
    ).toEqual(['individual_huf', 'individual_huf', 'company', 'firm', 'other', null]);
  });

  it('lists financial years newest first', () => {
    expect(financialYears('2025-04-01', '2026-12-10')).toEqual(['2026-27', '2025-26']);
    expect(financialYears('2027-01-01', '2026-12-10')).toEqual(['2026-27']);
    expect([financialYearOf('2027-03-31'), financialYearOf('2026-04-01')]).toEqual([
      '2026-27',
      '2026-27',
    ]);
  });
});
