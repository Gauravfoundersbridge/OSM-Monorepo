import { describe, expect, it } from 'vitest';
import {
  applyCount,
  countRows,
  countSubmitPayload,
  entryKey,
  removeCount,
  resolveBatch,
  startCount,
  unitsCounted,
} from './count';
import type { FloorCountTask } from './types';

const task = (over: Partial<FloorCountTask> = {}): FloorCountTask => ({
  id: 'ct-1',
  taskNo: 'CT-1',
  status: 'open',
  binId: 'bin-a',
  binCode: 'A-01-01',
  blind: false,
  recountOf: null,
  tolerancePct: 2,
  expected: [
    { skuId: 'tea', skuCode: 'TEA', skuName: 'Tea', batchId: null, batchNo: null, expectedQty: 5 },
    { skuId: 'oil', skuCode: 'OIL', skuName: 'Oil', batchId: 'b1', batchNo: 'L1', expectedQty: 2 },
    { skuId: 'oil', skuCode: 'OIL', skuName: 'Oil', batchId: 'b2', batchNo: 'L2', expectedQty: 3 },
  ],
  ...over,
});

const tea = { skuId: 'tea', skuCode: 'TEA', skuName: 'Tea', batchId: null, batchNo: null };

describe('count helpers (P9-FL-01)', () => {
  it('adds and sets counts per SKU and batch, keeping device counts on a fresh task copy', () => {
    let w = startCount(task());
    w = applyCount(w, tea, 1);
    w = applyCount(w, tea, 2);
    w = applyCount(w, { ...tea, skuId: 'oil', batchId: 'b1', batchNo: 'L1' }, 2);
    expect(unitsCounted(w)).toBe(5);
    w = applyCount(w, tea, 4, 'set');
    expect(w.counts.find((c) => c.skuId === 'tea')!.qty).toBe(4);
    const again = startCount(task({ status: 'in_progress' }), { ...w, binConfirmed: true });
    expect(again.counts).toHaveLength(2);
    expect(again.binConfirmed).toBe(true);
    expect(startCount(task({ id: 'other' }), w).counts).toEqual([]);
    expect(removeCount(w, entryKey(tea)).counts).toHaveLength(1);
  });

  it('resolves the batch from the label, a single expected batch, or asks', () => {
    const t = task();
    expect(resolveBatch(t, 'oil', 'l2', true)).toMatchObject({ batchId: 'b2', batchNo: 'L2' });
    expect(resolveBatch(t, 'oil', 'NEW', true)).toMatchObject({ batchId: null, batchNo: 'NEW' });
    expect(resolveBatch(t, 'oil', undefined, true)).toMatchObject({
      ambiguous: true,
      options: ['L1', 'L2'],
    });
    expect(resolveBatch(t, 'tea', undefined, false).ambiguous).toBe(false);
    const one = task({ expected: [t.expected[1]] });
    expect(resolveBatch(one, 'oil', undefined, true)).toMatchObject({
      batchId: 'b1',
      ambiguous: false,
    });
  });

  it('shows expected vs counted only on informed tasks', () => {
    const w = applyCount(startCount(task()), tea, 6);
    expect(
      countRows(w).map((r) => [r.skuCode, r.batchNo, r.counted, r.expected, r.variance]),
    ).toEqual([
      ['TEA', null, 6, 5, 1],
      ['OIL', 'L1', 0, 2, -2],
      ['OIL', 'L2', 0, 3, -3],
    ]);
    const blind = applyCount(
      startCount(
        task({
          blind: true,
          expected: task().expected.map((e) => ({ ...e, expectedQty: undefined })),
        }),
      ),
      tea,
      6,
    );
    expect(countRows(blind)).toEqual([
      {
        key: entryKey(tea),
        skuCode: 'TEA',
        skuName: 'Tea',
        batchNo: null,
        counted: 6,
        expected: null,
        variance: null,
      },
    ]);
  });

  it('builds count.submit, with emptyBin when nothing was counted', () => {
    expect(countSubmitPayload(startCount(task()))).toEqual({ lines: [], emptyBin: true });
    let w = applyCount(startCount(task()), tea, 3);
    w = applyCount(w, { ...tea, skuId: 'oil', batchId: 'b2', batchNo: 'L2' }, 1);
    w = applyCount(w, { ...tea, skuId: 'oil', batchNo: 'NEW' }, 1);
    expect(countSubmitPayload(w)).toEqual({
      lines: [
        { skuId: 'tea', countedQty: 3 },
        { skuId: 'oil', batchId: 'b2', countedQty: 1 },
        { skuId: 'oil', batchNo: 'NEW', countedQty: 1 },
      ],
    });
  });
});
