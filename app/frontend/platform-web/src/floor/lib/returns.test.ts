import { describe, expect, it } from 'vitest';
import {
  codeMatches,
  matchLine,
  missingLines,
  returnBlockers,
  returnCompletePayload,
  suggestedBin,
  type ReturnItemEntry,
  type ReturnWork,
} from './returns';
import type { ExpectedReturn, ReturnLookup } from './types';

const expected: ExpectedReturn = {
  id: 'er-1',
  locationId: 'loc-1',
  locationCode: 'BLR-1',
  kind: 'return',
  omsReturnId: 'RET-9',
  omsShipmentId: null,
  orderId: 'ord-1',
  orderNo: 'SO-1',
  awb: 'AWB123',
  courierAccountId: null,
  expectedOn: null,
  reasonCode: null,
  status: 'expected',
  receiptId: null,
  receiptNo: null,
  lines: [
    {
      orderLineId: 'ol-1',
      skuId: 'tea',
      skuCode: 'TEA',
      skuName: 'Tea',
      qty: 2,
      batchId: null,
      batchNo: null,
    },
    {
      orderLineId: 'ol-2',
      skuId: 'cof',
      skuCode: 'COF',
      skuName: 'Coffee',
      qty: 1,
      batchId: 'b1',
      batchNo: 'L1',
    },
  ],
  unitCount: 3,
  ageDays: 1,
  createdAt: '2026-12-18T00:00:00Z',
};

const bin = (code: string) => ({ binId: `bin-${code}`, binCode: code });
const lookup: ReturnLookup = {
  expected,
  receipt: null,
  suggestions: {
    returns: bin('RET'),
    refurbish: bin('REF'),
    damaged: bin('DMG'),
    quarantine: bin('QUA'),
    restockBySku: { tea: bin('A-01') },
  },
};

const item = (over: Partial<ReturnItemEntry>): ReturnItemEntry => ({
  id: 'i1',
  skuId: 'tea',
  skuCode: 'TEA',
  skuName: 'Tea',
  qty: 2,
  batchId: null,
  batchNo: null,
  orderLineId: 'ol-1',
  grade: 'A',
  photoFileIds: [],
  toBinId: 'bin-A-01',
  toBinCode: 'A-01',
  unexpected: false,
  ...over,
});

const work = (over: Partial<ReturnWork> = {}): ReturnWork => ({
  code: 'AWB123',
  lookup,
  unexpected: false,
  offline: false,
  items: [],
  missingPhotoFileIds: [],
  ...over,
});

describe('return helpers (P9-FL-01)', () => {
  it('matches the parcel code and the expected line of a scanned item', () => {
    expect(codeMatches(expected, 'awb123')).toBe(true);
    expect(codeMatches(expected, 'RET-9')).toBe(true);
    expect(codeMatches(expected, 'X')).toBe(false);
    expect(matchLine(expected, [], 'cof')?.orderLineId).toBe('ol-2');
    expect(matchLine(expected, [], 'rice')).toBeNull();
  });

  it('suggests a bin per grade; unexpected returns always go to quarantine', () => {
    expect(suggestedBin('A', 'tea', false, lookup, null)).toEqual(bin('A-01'));
    expect(suggestedBin('A', 'cof', false, lookup, null)).toEqual(bin('RET'));
    expect(suggestedBin('B', 'tea', false, lookup, null)).toEqual(bin('REF'));
    expect(suggestedBin('C', 'tea', false, lookup, null)).toEqual(bin('DMG'));
    expect(suggestedBin('E', 'tea', false, lookup, null)).toEqual(bin('QUA'));
    expect(suggestedBin('A', 'tea', true, lookup, null)).toEqual(bin('QUA'));
    // Offline with no lookup: the bootstrap's suggestions.
    expect(
      suggestedBin('A', 'tea', true, null, {
        returns: null,
        refurbish: null,
        damaged: null,
        quarantine: bin('Q2'),
      }),
    ).toEqual(bin('Q2'));
  });

  it('blocks Done until B–E items and missing units have photos', () => {
    expect(returnBlockers(work())).toEqual(['a photo of the opened parcel for the missing units']);
    const graded = work({
      items: [item({}), item({ id: 'i2', skuId: 'cof', orderLineId: 'ol-2', qty: 1, grade: 'C' })],
    });
    expect(returnBlockers(graded)).toEqual(['a photo for every grade B–E item']);
    expect(missingLines(graded)).toEqual([]);
    expect(
      returnBlockers(
        work({ items: [item({ grade: 'C', photoFileIds: ['f1'] })], missingPhotoFileIds: ['f2'] }),
      ),
    ).toEqual([]);
    expect(returnBlockers(work({ lookup: null, unexpected: true }))).toEqual([
      'scan at least one item',
    ]);
  });

  it('builds return.complete with missing units as grade D', () => {
    const w = work({
      items: [
        item({ qty: 1 }),
        item({ id: 'i2', qty: 1, grade: 'C', photoFileIds: ['f1'], toBinId: 'bin-DMG' }),
      ],
      missingPhotoFileIds: ['f9'],
    });
    expect(returnCompletePayload(w)).toEqual({
      expectedReturnId: 'er-1',
      code: 'AWB123',
      items: [
        { skuId: 'tea', qty: 1, orderLineId: 'ol-1', grade: 'A', toBinId: 'bin-A-01' },
        {
          skuId: 'tea',
          qty: 1,
          orderLineId: 'ol-1',
          grade: 'C',
          photoFileIds: ['f1'],
          toBinId: 'bin-DMG',
        },
        {
          skuId: 'cof',
          qty: 1,
          batchId: 'b1',
          orderLineId: 'ol-2',
          grade: 'D',
          missing: true,
          photoFileIds: ['f9'],
        },
      ],
    });
    const unexpected = work({
      lookup: null,
      unexpected: true,
      offline: true,
      code: 'AWB999',
      items: [item({ orderLineId: null, unexpected: true, toBinId: 'bin-QUA' })],
    });
    expect(returnCompletePayload(unexpected)).toEqual({
      code: 'AWB999',
      sourceKind: 'unexpected',
      items: [{ skuId: 'tea', qty: 2, grade: 'A', toBinId: 'bin-QUA' }],
    });
  });
});
