import {
  daysUntil,
  excessQty,
  lineProblems,
  needsExcessApproval,
  qcRequired,
  qcStatusFor,
  scannedUnits,
  statusAfterCount,
} from './grn-rules';
import {
  binAccepts,
  CandidateBin,
  PutawayItem,
  PutawayRule,
  ruleMatches,
  suggestPutaway,
} from './putaway-engine';

describe('GRN rules', () => {
  it('decides QC by warehouse policy and item-class checklists', () => {
    expect(qcRequired('none', 'cosmetic', ['cosmetic'])).toBe(false);
    expect(qcRequired('all', 'general', [])).toBe(true);
    expect(qcRequired('by_item_class', 'cosmetic', ['cosmetic', 'electronics'])).toBe(true);
    expect(qcRequired('by_item_class', 'food', ['cosmetic'])).toBe(false);
  });

  it('flags excess only beyond tolerance, and never on blind receipts', () => {
    expect(excessQty({ expectedQty: 100, receivedQty: 105 }, 5, false)).toBe(0);
    expect(excessQty({ expectedQty: 100, receivedQty: 106 }, 5, false)).toBe(6);
    expect(excessQty({ expectedQty: 0, receivedQty: 3 }, 5, false)).toBe(3);
    expect(excessQty({ expectedQty: 0, receivedQty: 300 }, 5, true)).toBe(0);
    expect(
      needsExcessApproval(
        [
          { expectedQty: 10, receivedQty: 8 },
          { expectedQty: 10, receivedQty: 12 },
        ],
        5,
        false,
      ),
    ).toBe(true);
    expect(needsExcessApproval([{ expectedQty: 10, receivedQty: 10 }], 5, false)).toBe(false);
  });

  it('requires batch and expiry where the SKU tracks them, only for received lines', () => {
    const base = {
      skuCode: 'NUT-001',
      receivedQty: 5,
      isBatchTracked: true,
      isExpiryTracked: true,
      batchNo: null,
      expiresOn: null,
    };
    expect(lineProblems(base).map((p) => p.code)).toEqual(['BATCH_REQUIRED', 'EXPIRY_REQUIRED']);
    expect(lineProblems({ ...base, batchNo: 'B1', expiresOn: '2027-01-01' })).toEqual([]);
    expect(lineProblems({ ...base, receivedQty: 0 })).toEqual([]);
  });

  it('multiplies case and inner scans, picks the next status and QC outcome', () => {
    expect(scannedUnits(2, 12)).toBe(24);
    expect(scannedUnits(3, 0)).toBe(3);
    expect(statusAfterCount(true)).toBe('qc_pending');
    expect(statusAfterCount(false)).toBe('qc_done');
    expect(qcStatusFor(10, 0)).toBe('passed');
    expect(qcStatusFor(0, 10)).toBe('failed');
    expect(qcStatusFor(7, 3)).toBe('partial');
  });

  it('counts days to expiry from UTC midnight', () => {
    expect(daysUntil('2026-12-23', new Date('2026-12-13T18:00:00Z'))).toBe(10);
    expect(daysUntil(null)).toBeNull();
  });
});

describe('put-away engine', () => {
  const item: PutawayItem = {
    skuId: 'sku-1',
    category: 'Skincare',
    itemClass: 'cosmetic',
    isBatchTracked: true,
    batchId: 'b-1',
    daysToExpiry: 200,
    qty: 50,
    vendorPartyId: null,
  };
  const bin = (over: Partial<CandidateBin>): CandidateBin => ({
    id: over.code ?? 'x',
    code: 'x',
    zoneId: 'z-pick',
    zoneKind: 'pick',
    pickSequence: 100,
    status: 'active',
    allowedItemClasses: [],
    mixedSkuAllowed: false,
    mixedBatchAllowed: false,
    fixedSkuId: null,
    freeUnits: 200,
    skuIds: [],
    batchIds: [],
    ...over,
  });

  it('matches every set condition', () => {
    const rule: PutawayRule = {
      id: 'r',
      priority: 1,
      name: 'Short expiry',
      conditions: { category: 'Skincare', expiryWithinDays: 90 },
      targetKind: 'nearest_empty',
      targetZoneId: null,
      targetBinId: null,
    };
    expect(ruleMatches(rule, item)).toBe(false);
    expect(ruleMatches(rule, { ...item, daysToExpiry: 30 })).toBe(true);
    expect(ruleMatches({ ...rule, conditions: { minQty: 100 } }, item)).toBe(false);
    expect(ruleMatches({ ...rule, conditions: {} }, item)).toBe(true);
  });

  it('refuses blocked, wrong-class, fixed-to-other, mixed and full bins', () => {
    expect(binAccepts(bin({ status: 'blocked' }), item)).toBe(false);
    expect(binAccepts(bin({ allowedItemClasses: ['food'] }), item)).toBe(false);
    expect(binAccepts(bin({ fixedSkuId: 'sku-2' }), item)).toBe(false);
    expect(binAccepts(bin({ skuIds: ['sku-2'] }), item)).toBe(false);
    expect(binAccepts(bin({ skuIds: ['sku-2'], mixedSkuAllowed: true }), item)).toBe(true);
    expect(binAccepts(bin({ skuIds: ['sku-1'], batchIds: ['b-9'] }), item)).toBe(false);
    expect(binAccepts(bin({ freeUnits: 0 }), item)).toBe(false);
    expect(binAccepts(bin({}), item)).toBe(true);
  });

  it('prefers a bin already holding the SKU, then empty pick faces in walk order', () => {
    const bins = [
      bin({ code: 'P-2', pickSequence: 20 }),
      bin({ code: 'P-1', pickSequence: 10 }),
      bin({ code: 'P-9', pickSequence: 90, skuIds: ['sku-1'], batchIds: ['b-1'] }),
    ];
    const out = suggestPutaway(item, [], bins).map((s) => s.binCode);
    expect(out).toEqual(['P-9', 'P-1', 'P-2']);
  });

  it('goes to bulk when the quantity exceeds every pick face', () => {
    const bins = [
      bin({ code: 'P-1', freeUnits: 40 }),
      bin({ code: 'B-1', zoneId: 'z-bulk', zoneKind: 'bulk', freeUnits: 5000, pickSequence: 900 }),
    ];
    expect(suggestPutaway(item, [], bins)[0].binCode).toBe('B-1');
    expect(suggestPutaway({ ...item, qty: 30 }, [], bins)[0].binCode).toBe('P-1');
  });

  it('applies rules in priority order before the defaults; whole fits rank first', () => {
    const rules: PutawayRule[] = [
      {
        id: 'r2',
        priority: 20,
        name: 'Cool zone',
        conditions: { itemClass: 'cosmetic' },
        targetKind: 'zone',
        targetZoneId: 'z-cool',
        targetBinId: null,
      },
      {
        id: 'r1',
        priority: 10,
        name: 'Fixed bin',
        conditions: { skuId: 'sku-1' },
        targetKind: 'fixed_bin',
        targetZoneId: null,
        targetBinId: 'F-1',
      },
    ];
    const bins = [
      bin({ code: 'P-1', pickSequence: 1 }),
      bin({ code: 'C-1', zoneId: 'z-cool', pickSequence: 50 }),
      bin({ code: 'F-1', pickSequence: 70, freeUnits: 20 }),
    ];
    const out = suggestPutaway(item, rules, bins);
    expect(out.map((s) => [s.binCode, s.ruleId, s.fits])).toEqual([
      ['C-1', 'r2', true],
      ['P-1', null, true],
      ['F-1', 'r1', false],
    ]);
  });
});
