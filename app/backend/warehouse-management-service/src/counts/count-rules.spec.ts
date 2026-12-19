import {
  accuracyPct,
  approvalLevelFor,
  classifyLine,
  countApprovalRefusal,
  DEFAULT_COUNT_LIMITS,
  mergeCount,
  nextRunOn,
  variancePct,
} from './count-rules';

describe('count rules (P9-BE-02)', () => {
  it('classifies lines: match, recount above tolerance, approval otherwise', () => {
    expect(classifyLine({ expected: 50, counted: 50, tolerancePct: 2, isRecount: false })).toBe(
      'match',
    );
    expect(classifyLine({ expected: 100, counted: 99, tolerancePct: 2, isRecount: false })).toBe(
      'pending_approval',
    );
    expect(classifyLine({ expected: 100, counted: 90, tolerancePct: 2, isRecount: false })).toBe(
      'recount',
    );
    // A recount's variance goes to approval whatever its size.
    expect(classifyLine({ expected: 100, counted: 90, tolerancePct: 2, isRecount: true })).toBe(
      'pending_approval',
    );
    // Stock found in a bin that should be empty is 100% off.
    expect(variancePct(0, 3)).toBe(100);
    expect(classifyLine({ expected: 0, counted: 3, tolerancePct: 2, isRecount: false })).toBe(
      'recount',
    );
  });

  it('sets the approval level by value and refuses above the role limit or own counts', () => {
    expect(approvalLevelFor(-40_000, DEFAULT_COUNT_LIMITS)).toBe('supervisor');
    expect(approvalLevelFor(900_000, DEFAULT_COUNT_LIMITS)).toBe('manager');
    expect(approvalLevelFor(9_000_000, DEFAULT_COUNT_LIMITS)).toBe('owner');
    const base = {
      level: 'manager' as const,
      valuePaise: 900_000,
      canApprove: true,
      actorUserId: 'u2',
      countedBy: 'u1',
      limits: DEFAULT_COUNT_LIMITS,
    };
    expect(countApprovalRefusal({ ...base, roles: ['supervisor'] })).toBe('LIMIT_EXCEEDED');
    expect(countApprovalRefusal({ ...base, roles: ['warehouse_manager'] })).toBeNull();
    expect(
      countApprovalRefusal({ ...base, roles: ['warehouse_manager'], personalLimitPaise: 100_000 }),
    ).toBe('LIMIT_EXCEEDED');
    expect(countApprovalRefusal({ ...base, roles: ['owner'], valuePaise: 1e9 })).toBeNull();
    expect(countApprovalRefusal({ ...base, roles: ['owner'], actorUserId: 'u1' })).toBe('SELF');
    expect(countApprovalRefusal({ ...base, roles: ['owner'], canApprove: false })).toBe(
      'NOT_PERMITTED',
    );
  });

  it('merges counted and expected positions (uncounted = 0, unknown = expected 0)', () => {
    const rows = mergeCount(
      [
        { skuId: 'a', batchId: 'b1', qty: 10 },
        { skuId: 'b', batchId: null, qty: 4 },
      ],
      [
        { skuId: 'a', batchId: 'b1', qty: 6 },
        { skuId: 'a', batchId: 'b1', qty: 3 },
        { skuId: 'c', batchId: null, qty: 2 },
      ],
    );
    expect(rows).toEqual([
      { skuId: 'a', batchId: 'b1', expected: 10, counted: 9 },
      { skuId: 'b', batchId: null, expected: 4, counted: 0 },
      { skuId: 'c', batchId: null, expected: 0, counted: 2 },
    ]);
  });

  it('computes accuracy and the next run of a schedule', () => {
    expect(accuracyPct(0, 0)).toBeNull();
    expect(accuracyPct(8, 5)).toBe(62.5);
    const from = new Date('2026-12-16T10:00:00Z'); // a Wednesday
    expect(nextRunOn({ frequency: 'once' }, from)).toBeNull();
    expect(nextRunOn({ frequency: 'daily' }, from)).toBe('2026-12-17');
    expect(nextRunOn({ frequency: 'weekly', dayOfWeek: 1 }, from)).toBe('2026-12-21');
    expect(nextRunOn({ frequency: 'monthly', dayOfMonth: 5 }, from)).toBe('2027-01-05');
  });
});
