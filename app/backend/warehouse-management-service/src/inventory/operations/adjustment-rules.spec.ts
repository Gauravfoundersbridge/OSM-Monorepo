import {
  approvalLevel,
  approvalRefusal,
  fifoValue,
  lineProblem,
  toLedgerLine,
} from './adjustment-rules';

const line = { skuId: 's', binId: 'b', batchId: null, state: 'available' as const };
const T = { managerPaise: 500_000, ownerPaise: 5_000_000 };

describe('adjustment rules (P4-BE-02)', () => {
  it('enforces direction per kind', () => {
    expect(lineProblem('found', { ...line, qtyDelta: -1 })).toMatch(/positive/);
    expect(lineProblem('damage', { ...line, qtyDelta: 2 })).toMatch(/negative/);
    expect(lineProblem('scrap', { ...line, qtyDelta: 2 })).toMatch(/negative/);
    expect(lineProblem('count', { ...line, qtyDelta: 0 })).toMatch(/not be 0/);
    expect(lineProblem('count', { ...line, qtyDelta: -3 })).toBeNull();
    expect(lineProblem('count', { ...line, qtyDelta: 3 })).toBeNull();
    expect(lineProblem('count', { ...line, state: 'reserved', qtyDelta: -1 })).toMatch(/reserved/);
    expect(lineProblem('damage', { ...line, state: 'damaged', qtyDelta: -1 })).toMatch(/already/);
    expect(lineProblem('count', { ...line, toBinId: 'x', qtyDelta: -1 })).toMatch(/destination/);
  });

  it('maps lines onto ledger movements', () => {
    const cost = { unitCostPaise: '100' };
    expect(toLedgerLine('found', { ...line, ...cost, qtyDelta: 4 })).toMatchObject({
      toState: 'available',
      toBinId: 'b',
      qty: 4,
      unitCostPaise: '100',
    });
    expect(toLedgerLine('count', { ...line, ...cost, qtyDelta: -4 })).toMatchObject({
      fromState: 'available',
      fromBinId: 'b',
      qty: 4,
    });
    expect(toLedgerLine('count', { ...line, ...cost, qtyDelta: -4 }).toState).toBeUndefined();
    expect(
      toLedgerLine('damage', { ...line, ...cost, toBinId: 'dmg', qtyDelta: -2 }),
    ).toMatchObject({ fromState: 'available', toState: 'damaged', fromBinId: 'b', toBinId: 'dmg' });
    expect(toLedgerLine('damage', { ...line, ...cost, qtyDelta: -2 })).toMatchObject({
      toBinId: 'b',
    });
    expect(
      toLedgerLine('scrap', { ...line, ...cost, state: 'damaged', qtyDelta: -2 }),
    ).toMatchObject({ fromState: 'damaged', toState: 'scrapped' });
  });

  it('values stock FIFO, oldest layer first, with a fallback for the rest', () => {
    const layers = [
      { qty: 5, unitCostPaise: 100 },
      { qty: 10, unitCostPaise: 200 },
    ];
    expect(fifoValue(layers, 7, 999)).toEqual({ valuePaise: 900, unitCostPaise: 129 });
    expect(fifoValue(layers, 20, 300)).toEqual({ valuePaise: 4000, unitCostPaise: 200 });
    expect(fifoValue([], 3, 250)).toEqual({ valuePaise: 750, unitCostPaise: 250 });
  });

  it('picks the approval level from the thresholds', () => {
    expect(approvalLevel({ negativePaise: 500_000, positivePaise: 0 }, T)).toBe('none');
    expect(approvalLevel({ negativePaise: 500_001, positivePaise: 0 }, T)).toBe('manager');
    expect(approvalLevel({ negativePaise: 0, positivePaise: 600_000 }, T)).toBe('manager');
    expect(approvalLevel({ negativePaise: 5_000_001, positivePaise: 0 }, T)).toBe('owner');
    // positive stock never needs the owner
    expect(approvalLevel({ negativePaise: 0, positivePaise: 9_000_000 }, T)).toBe('manager');
  });

  it('applies the approval chain and limits', () => {
    const base = {
      level: 'manager' as const,
      totalPaise: 1_000_000,
      roles: ['warehouse_manager' as const],
      canApprove: true,
      limitPaise: null,
      actorUserId: 'mgr',
      submittedBy: 'sup',
    };
    expect(approvalRefusal(base)).toBeNull();
    expect(approvalRefusal({ ...base, canApprove: false })).toBe('NOT_PERMITTED');
    expect(approvalRefusal({ ...base, submittedBy: 'mgr' })).toBe('SELF');
    expect(approvalRefusal({ ...base, level: 'owner' })).toBe('OWNER_REQUIRED');
    expect(approvalRefusal({ ...base, limitPaise: 999_999 })).toBe('LIMIT_EXCEEDED');
    expect(approvalRefusal({ ...base, limitPaise: 1_000_000 })).toBeNull();
    expect(
      approvalRefusal({ ...base, level: 'owner', roles: ['owner'], limitPaise: 1 }),
    ).toBeNull();
  });
});
