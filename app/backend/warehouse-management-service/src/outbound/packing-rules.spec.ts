import {
  allocateScan,
  expectedWeight,
  incompleteBundles,
  PackPoolRow,
  stubAwb,
  weightStatus,
} from './packing-rules';
import { packageLabelPdf, packageLabelZpl, packingSlipPdf } from './packing-docs';

const row = (over: Partial<PackPoolRow>): PackPoolRow => ({
  orderLineId: 'L1',
  skuId: 'A',
  batchId: null,
  binId: 'B1',
  bundleSkuId: null,
  remaining: 2,
  ...over,
});

describe('packing rules (P8-BE-01, task.md §7.7)', () => {
  it('expected weight = Σ unit weight × qty + tare, tolerance max(pct, 20 g)', () => {
    expect(
      expectedWeight(
        [
          { qty: 2, unitWeightG: 250 },
          { qty: 1, unitWeightG: 100 },
        ],
        50,
        5,
      ),
    ).toEqual({ expected: 650, min: 617, max: 683 });
    // Small parcels get the 20 g floor.
    expect(expectedWeight([{ qty: 1, unitWeightG: 100 }], 0, 5)).toEqual({
      expected: 100,
      min: 80,
      max: 120,
    });
    expect(expectedWeight([{ qty: 1, unitWeightG: null }], 10, 5)).toBeNull();
  });

  it('weight status: pending, ok inside the window, out of tolerance outside, unchecked without weights', () => {
    const w = { expected: 650, min: 617, max: 683 };
    expect(weightStatus(null, w)).toBe('pending');
    expect(weightStatus(640, w)).toBe('ok');
    expect(weightStatus(617, w)).toBe('ok');
    expect(weightStatus(700, w)).toBe('out_of_tolerance');
    expect(weightStatus(500, null)).toBe('unchecked');
  });

  it('a scan packs picked units: wrong item, wrong batch and over-pack block', () => {
    const pool = [
      row({ skuId: 'A', remaining: 1, binId: 'B1' }),
      row({ skuId: 'A', remaining: 2, binId: 'B2' }),
      row({ skuId: 'C', batchId: 'C-1', remaining: 3, orderLineId: 'L2' }),
    ];
    const ok = allocateScan(pool, { skuId: 'A', skuCode: 'A', qty: 3, batchTracked: false });
    expect(ok).toEqual({
      ok: true,
      portions: [
        { row: pool[0], qty: 1 },
        { row: pool[1], qty: 2 },
      ],
    });
    expect(
      allocateScan(pool, { skuId: 'Z', skuCode: 'Z', qty: 1, batchTracked: false }),
    ).toMatchObject({ ok: false, code: 'WRONG_SKU' });
    expect(
      allocateScan(pool, { skuId: 'A', skuCode: 'A', qty: 4, batchTracked: false }),
    ).toMatchObject({ ok: false, code: 'OVER_PACK' });
    expect(
      allocateScan(pool, { skuId: 'C', skuCode: 'C', qty: 1, batchTracked: true, batchId: 'C-9' }),
    ).toMatchObject({ ok: false, code: 'WRONG_BATCH' });
    expect(
      allocateScan(pool, { skuId: 'C', skuCode: 'C', qty: 1, batchTracked: true }),
    ).toMatchObject({ ok: false, code: 'WRONG_BATCH' });
    expect(
      allocateScan(pool, { skuId: 'C', skuCode: 'C', qty: 3, batchTracked: true, batchId: 'C-1' }),
    ).toMatchObject({ ok: true });
    const done = [row({ remaining: 0 })];
    expect(
      allocateScan(done, { skuId: 'A', skuCode: 'A', qty: 1, batchTracked: false }),
    ).toMatchObject({ ok: false, code: 'OVER_PACK', detail: 'A is already fully packed' });
  });

  it('a package holds whole bundles only', () => {
    const bundles = [
      {
        orderLineId: 'L1',
        bundleSkuId: 'GIFT',
        bundleCode: 'GIFT-BOX',
        components: [
          { skuId: 'A', perUnit: 1 },
          { skuId: 'B', perUnit: 2 },
        ],
      },
    ];
    expect(incompleteBundles([], bundles)).toEqual([]);
    expect(
      incompleteBundles(
        [
          { orderLineId: 'L1', skuId: 'A', qty: 1 },
          { orderLineId: 'L1', skuId: 'B', qty: 2 },
        ],
        bundles,
      ),
    ).toEqual([]);
    expect(incompleteBundles([{ orderLineId: 'L1', skuId: 'A', qty: 1 }], bundles)).toEqual([
      'GIFT-BOX: scan every component (1 set started)',
    ]);
    expect(
      incompleteBundles(
        [
          { orderLineId: 'L1', skuId: 'A', qty: 2 },
          { orderLineId: 'L1', skuId: 'B', qty: 3 },
        ],
        bundles,
      ),
    ).toHaveLength(1);
  });

  it('stub AWB: courier prefix + 9 digits', () => {
    expect(stubAwb('DELHIVERY', 100000001)).toBe('DEL100000001');
    expect(stubAwb('BD', 7)).toBe('BDX000000007');
    expect(stubAwb(null, 12)).toBe('AWB000000012');
  });

  it('renders the "k of N" courier label and the packing slip', () => {
    const input = {
      awb: 'DEL100000001',
      packageRef: 'PKG-BLR-1001',
      orderId: 'ORD-1',
      orderNo: 'SO-1',
      packageNo: 1,
      packageCount: 2,
      courierAccountId: 'DELHIVERY',
      weightG: 640,
      dims: { lengthMm: 300, widthMm: 200, heightMm: 100 },
      locationCode: 'BLR-WH1',
    };
    const zpl = packageLabelZpl(input);
    expect(zpl).toContain('Package 1 of 2');
    expect(zpl).toContain('^FDDEL100000001^FS');
    expect(packageLabelPdf(input).subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    const slip = packingSlipPdf({
      ...input,
      items: [{ skuCode: 'A', skuName: 'Alpha (gift)', batchNo: null, qty: 2 }],
    }).toString('latin1');
    expect(slip).toContain('Packing slip');
    expect(slip).toContain('Alpha \\(gift\\)');
  });
});
