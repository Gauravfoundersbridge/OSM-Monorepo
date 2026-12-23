import { Candidate } from '../inventory/allocation/fefo';
import {
  buildableKits,
  earliestExpiry,
  planBuild,
  rollUpCost,
  splitBreakCost,
} from './kitting-rules';

const cand = (
  binId: string,
  batchId: string,
  qty: number,
  expiresOn: string | null,
): Candidate => ({
  binId,
  batchId,
  qty,
  expiresOn,
  receivedOn: '2026-01-01',
  batchStatus: 'active',
  pickSequence: 1,
  zoneKind: 'pick',
  binStatus: 'active',
  isPickable: true,
});

describe('kitting rules (P9-BE-04)', () => {
  const today = new Date('2026-12-19T00:00:00Z');

  it('consumes components FEFO and reports shortfalls', () => {
    const candidates = new Map([
      ['soap', [cand('B2', 'late', 100, '2027-09-01'), cand('B1', 'early', 60, '2027-03-01')]],
      ['towel', [cand('B3', 't', 50, null)]],
    ]);
    const plan = planBuild(
      [
        { skuId: 'soap', perKit: 1, isExpiryTracked: true },
        { skuId: 'towel', perKit: 1, isExpiryTracked: false },
      ],
      100,
      candidates,
      today,
    );
    expect(plan.lines.filter((l) => l.skuId === 'soap')).toEqual([
      { skuId: 'soap', binId: 'B1', batchId: 'early', qty: 60 },
      { skuId: 'soap', binId: 'B2', batchId: 'late', qty: 40 },
    ]);
    expect(plan.short).toEqual([{ skuId: 'towel', qty: 50 }]);
  });

  it('takes the earliest component expiry and rolls up cost with labour', () => {
    expect(earliestExpiry(['2027-09-01', null, '2027-03-01'])).toBe('2027-03-01');
    expect(earliestExpiry([null])).toBeNull();
    expect(
      rollUpCost(
        [
          { qty: 100, unitCostPaise: 5_000 },
          { qty: 200, unitCostPaise: 1_250 },
        ],
        100,
        1_500,
      ),
    ).toEqual({ unitCostPaise: 9_000, totalCostPaise: 900_000, componentCostPaise: 750_000 });
  });

  it('splits a break by standard cost and counts buildable kits', () => {
    const split = splitBreakCost(9_000, [
      { skuId: 'a', perKit: 1, standardCostPaise: 6_000 },
      { skuId: 'b', perKit: 2, standardCostPaise: 1_500 },
    ]);
    expect(split.get('a')).toBe(6_000);
    expect(split.get('b')).toBe(1_500);
    expect(
      buildableKits(
        [
          { skuId: 'a', perKit: 1 },
          { skuId: 'b', perKit: 2 },
        ],
        new Map([
          ['a', 40],
          ['b', 50],
        ]),
      ),
    ).toBe(25);
  });
});
