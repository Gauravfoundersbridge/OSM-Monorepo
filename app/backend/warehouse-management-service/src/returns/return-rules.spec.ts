import {
  dispositionFor,
  isUnexpectedSku,
  photoRequired,
  receiptSourceKind,
  returnBatchNo,
  shortfall,
} from './return-rules';

describe('return rules (P9-BE-01)', () => {
  it('maps grades to dispositions (task.md §7.8)', () => {
    const opts = { unexpectedReceipt: false, missing: false };
    expect(dispositionFor('A', opts)).toEqual({
      disposition: 'restock',
      toState: 'available',
      zoneKind: 'returns',
    });
    expect(dispositionFor('B', opts).disposition).toBe('refurbish');
    expect(dispositionFor('C', opts).toState).toBe('damaged');
    expect(dispositionFor('D', opts)).toEqual({
      disposition: 'claim',
      toState: null,
      zoneKind: null,
    });
    expect(dispositionFor('E', opts).zoneKind).toBe('quarantine');
    // Unexpected returns are quarantined whatever the grade; missing units are claims.
    expect(dispositionFor('A', { unexpectedReceipt: true, missing: false }).disposition).toBe(
      'quarantine',
    );
    expect(dispositionFor('A', { unexpectedReceipt: false, missing: true }).disposition).toBe(
      'claim',
    );
  });

  it('needs photos for B–E only', () => {
    expect(photoRequired('A')).toBe(false);
    for (const g of ['B', 'C', 'D', 'E'] as const) expect(photoRequired(g)).toBe(true);
  });

  it('finds missing units and unexpected SKUs', () => {
    const expected = [
      { orderLineId: 'L1', skuId: 's1', qty: 2 },
      { orderLineId: 'L2', skuId: 's2', qty: 1 },
    ];
    expect(
      shortfall(expected, [{ orderLineId: null, skuId: 's1', qty: 1, missing: false }]),
    ).toEqual([
      { orderLineId: 'L1', skuId: 's1', qty: 1 },
      { orderLineId: 'L2', skuId: 's2', qty: 1 },
    ]);
    expect(isUnexpectedSku(expected, 's9')).toBe(true);
    expect(isUnexpectedSku(expected, 's1')).toBe(false);
    expect(isUnexpectedSku([], 's9')).toBe(false);
  });

  it('decides the source kind and the dated return batch', () => {
    expect(receiptSourceKind(null)).toBe('unexpected');
    expect(receiptSourceKind({ kind: 'rto' })).toBe('rto');
    expect(receiptSourceKind({ kind: 'return' }, 'unexpected')).toBe('unexpected');
    expect(returnBatchNo(new Date('2026-12-19T08:00:00Z'))).toBe('RET-261219');
  });
});
