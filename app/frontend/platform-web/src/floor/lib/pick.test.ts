import { describe, expect, it } from 'vitest';
import {
  applyPick,
  applyRelocate,
  applyShort,
  applySkip,
  applyTotes,
  nextStop,
  portions,
  slotCount,
  unitsLeft,
} from './pick';
import type { PickLine, PickListDetail } from './types';

const line = (id: string, sequence: number, binId: string, qty = 2, slot = 1): PickLine => ({
  id,
  sequence,
  status: 'open',
  orderId: `SO-${slot}`,
  orderNo: null,
  skuId: 'sku',
  skuCode: 'TEA',
  skuName: 'Tea',
  binId,
  binCode: binId.toUpperCase(),
  zoneCode: 'A',
  batchId: null,
  batchNo: null,
  expiresOn: null,
  qtyToPick: qty,
  qtyPicked: 0,
  qtyShort: 0,
  remaining: qty,
  toteSlot: slot,
  toteCode: null,
  shortReason: null,
  skippedAt: null,
});

const list = (lines: PickLine[], kind: PickListDetail['kind'] = 'cluster'): PickListDetail => ({
  id: 'pl',
  picklistNo: 'PL-1',
  kind,
  status: 'assigned',
  locationId: 'loc',
  waveNo: 'WV-1',
  orderCount: 2,
  unitCount: lines.reduce((s, l) => s + l.qtyToPick, 0),
  toteCodes: [],
  lines,
});

describe('pick list on the device (P7-FL-01)', () => {
  it('visits one bin at a time in path order, skipped bins last', () => {
    const d = list([line('a1', 1, 'a'), line('b1', 2, 'b'), line('a2', 3, 'a', 1, 2)]);
    expect(nextStop(d.lines)).toMatchObject({ binId: 'a', remaining: 3 });
    expect(nextStop(d.lines)!.lines.map((l) => l.id)).toEqual(['a1', 'a2']);
    const skipped = applySkip(d, ['a1', 'a2'], '2026-12-18T10:00:00Z');
    expect(nextStop(skipped.lines)!.binId).toBe('b');
    // Picking a skipped line clears its skip, like the server.
    expect(applyPick(skipped, [{ lineId: 'a1', qty: 1 }]).lines[0].skippedAt).toBeNull();
  });

  it('settles lines as picked or short and finishes the path', () => {
    let d = list([line('a1', 1, 'a'), line('b1', 2, 'b')]);
    d = applyPick(d, [{ lineId: 'a1', qty: 2 }]);
    expect(d.lines[0]).toMatchObject({ status: 'picked', remaining: 0 });
    expect(d.status).toBe('in_progress');
    d = applyPick(d, [{ lineId: 'b1', qty: 1 }]);
    d = applyShort(d, 'b1', 1, 'not_found');
    expect(d.lines[1]).toMatchObject({ status: 'short', qtyShort: 1, shortReason: 'not_found' });
    expect(nextStop(d.lines)).toBeNull();
    expect(unitsLeft(d)).toBe(0);
  });

  it('spreads a batch pick over the open lines in path order', () => {
    const lines = [line('x2', 2, 'a', 3), line('x1', 1, 'a', 2)];
    expect(portions(lines, 4)).toEqual([
      { lineId: 'x1', qty: 2 },
      { lineId: 'x2', qty: 2 },
    ]);
  });

  it('moves a line to the offered bin and puts totes in their slots', () => {
    const d = list([line('a1', 1, 'a'), line('b1', 2, 'b', 2, 2)]);
    expect(applyRelocate(d, 'a1', { binId: 'c', binCode: 'C' }).lines[0]).toMatchObject({
      binId: 'c',
      binCode: 'C',
      zoneCode: 'A',
    });
    expect(slotCount(d)).toBe(2);
    expect(slotCount({ ...d, kind: 'batch' })).toBe(1);
    expect(applyTotes(d, ['T-1', 'T-2']).lines.map((l) => l.toteCode)).toEqual(['T-1', 'T-2']);
    expect(applyTotes({ ...d, kind: 'single' }, ['T-9']).lines.map((l) => l.toteCode)).toEqual([
      'T-9',
      'T-9',
    ]);
  });
});
