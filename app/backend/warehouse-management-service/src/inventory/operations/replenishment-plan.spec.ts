import { planReplenishment, ReplenishmentSource } from './replenishment-plan';

const src = (
  binId: string,
  qty: number,
  extra: Partial<ReplenishmentSource> = {},
): ReplenishmentSource => ({
  binId,
  batchId: null,
  qty,
  expiresOn: null,
  receivedOn: '2026-01-01',
  pickSequence: 1,
  ...extra,
});

const base = { minQty: 10, maxQty: 50, fefo: false, singleBatch: false, currentBatchId: null };

describe('replenishment planner (P4-BE-04)', () => {
  it('does nothing at or above min', () => {
    expect(planReplenishment({ ...base, current: 10, sources: [src('a', 100)] })).toEqual({
      need: 0,
      lines: [],
      shortQty: 0,
    });
  });

  it('fills up to max from the oldest receipt first (FIFO)', () => {
    const plan = planReplenishment({
      ...base,
      current: 4,
      sources: [src('new', 100, { receivedOn: '2026-03-01' }), src('old', 30)],
    });
    expect(plan.need).toBe(46);
    expect(plan.lines).toEqual([
      { binId: 'old', batchId: null, qty: 30 },
      { binId: 'new', batchId: null, qty: 16 },
    ]);
    expect(plan.shortQty).toBe(0);
  });

  it('uses earliest expiry first for FEFO SKUs and reports shortfalls', () => {
    const plan = planReplenishment({
      ...base,
      fefo: true,
      current: 0,
      sources: [
        src('late', 5, { batchId: 'B2', expiresOn: '2027-06-01' }),
        src('soon', 5, { batchId: 'B1', expiresOn: '2027-01-01' }),
      ],
    });
    expect(plan.lines.map((l) => l.binId)).toEqual(['soon', 'late']);
    expect(plan.shortQty).toBe(40);
  });

  it('keeps a single-batch pick face to one batch', () => {
    const sources = [
      src('x', 20, { batchId: 'B1', expiresOn: '2027-01-01' }),
      src('y', 40, { batchId: 'B2', expiresOn: '2027-02-01' }),
      src('z', 40, { batchId: 'B1', expiresOn: '2027-01-01', pickSequence: 9 }),
    ];
    const fresh = planReplenishment({
      ...base,
      fefo: true,
      singleBatch: true,
      current: 0,
      sources,
    });
    expect(new Set(fresh.lines.map((l) => l.batchId))).toEqual(new Set(['B1']));
    expect(fresh.lines.reduce((s, l) => s + l.qty, 0)).toBe(50);
    const pinned = planReplenishment({
      ...base,
      fefo: true,
      singleBatch: true,
      currentBatchId: 'B2',
      current: 5,
      sources,
    });
    expect(pinned.lines).toEqual([{ binId: 'y', batchId: 'B2', qty: 40 }]);
    expect(pinned.shortQty).toBe(5);
  });
});
