import { describe, expect, it } from 'vitest';
import {
  applyBox,
  applyClose,
  applyDispatchScan,
  applyItems,
  applyLabel,
  applyWeight,
  checkScan,
  expectedWeight,
  fromSession,
  incompleteBundles,
  lineGroups,
  matchDispatch,
  packageRef,
  startPackage,
  unitsToPack,
  weightCheck,
} from './pack';
import type { LabelResponse, ManifestDetail, PackLine, PackSession } from './types';

const line = (over: Partial<PackLine>): PackLine => ({
  orderLineId: 'ol-1',
  skuId: 'sku-tea',
  skuCode: 'TEA-250',
  skuName: 'Tea 250 g',
  imageUrl: null,
  unitWeightG: 250,
  isBatchTracked: false,
  isSerialCaptured: false,
  barcodes: [
    { barcode: '8901234567893', kind: 'unit', qtyPer: 1 },
    { barcode: '18901234567890', kind: 'case', qtyPer: 6 },
  ],
  picked: 7,
  packed: 0,
  remaining: 7,
  bundle: null,
  batches: [{ batchId: null, batchNo: null, expiresOn: null, picked: 7, packed: 0, remaining: 7 }],
  ...over,
});

const kit = { skuId: 'sku-kit', skuCode: 'KIT-1', skuName: 'Gift kit', perUnit: 1, bundleQty: 1 };

function session(lines: PackLine[] = [line({})]): PackSession {
  return {
    order: {
      id: 'oo-1',
      orderId: 'SO-1',
      orderNo: 'SO-1',
      status: 'picked',
      locationId: 'loc-1',
      locationCode: 'BLR-1',
      courierAccountId: 'DELHIVERY',
      channelId: null,
      cutoffAt: null,
      flaggedAt: null,
      flagReason: null,
      toteCodes: ['T-01'],
    },
    lines,
    bundles: lines.some((l) => l.bundle)
      ? [
          {
            orderLineId: 'ol-2',
            skuId: 'sku-kit',
            skuCode: 'KIT-1',
            skuName: 'Gift kit',
            qty: 1,
            components: [
              { skuId: 'sku-cof', skuCode: 'COF-100', perUnit: 1 },
              { skuId: 'sku-mug', skuCode: 'MUG-1', perUnit: 1 },
            ],
          },
        ]
      : [],
    packages: [],
    boxes: [
      {
        id: 'box-m',
        code: 'BOX-M',
        name: 'Medium',
        lengthMm: 300,
        widthMm: 200,
        heightMm: 150,
        tareG: 150,
        maxWeightG: null,
      },
    ],
    settings: { weightTolerancePct: 5, minToleranceG: 20, photoRequired: true },
    complete: false,
  };
}

const bundleLines = () => [
  line({}),
  line({
    orderLineId: 'ol-2',
    skuId: 'sku-cof',
    skuCode: 'COF-100',
    skuName: 'Coffee',
    unitWeightG: 100,
    barcodes: [{ barcode: '8901234567800', kind: 'unit', qtyPer: 1 }],
    picked: 1,
    remaining: 1,
    bundle: kit,
    batches: [],
  }),
  line({
    orderLineId: 'ol-2',
    skuId: 'sku-mug',
    skuCode: 'MUG-1',
    skuName: 'Mug',
    unitWeightG: 300,
    barcodes: [{ barcode: '8901234567817', kind: 'unit', qtyPer: 1 }],
    picked: 1,
    remaining: 1,
    bundle: kit,
    batches: [],
  }),
];

describe('pack on the device (P8-FL-01)', () => {
  it('counts a case barcode as its pack size and blocks wrong items and over-packing', () => {
    let work = startPackage(fromSession(session()), 'evt-1');
    expect(packageRef(work.pkg!)).toEqual({ packageClientEventId: 'evt-1' });
    const caseScan = checkScan(work.session, '18901234567890');
    expect(caseScan).toMatchObject({ ok: true, qty: 6, skuCode: 'TEA-250' });
    work = applyItems(work, caseScan.ok ? caseScan.allocations : []);
    expect(work.session.lines[0]).toMatchObject({ packed: 6, remaining: 1 });
    expect(work.pkg!.items).toEqual([
      expect.objectContaining({ orderLineId: 'ol-1', skuId: 'sku-tea', qty: 6 }),
    ]);
    // Another case is more than is left.
    expect(checkScan(work.session, '18901234567890')).toMatchObject({
      ok: false,
      code: 'OVER_PACK',
    });
    expect(checkScan(work.session, '0000000000000')).toMatchObject({
      ok: false,
      code: 'WRONG_SKU',
    });
    const unit = checkScan(work.session, '8901234567893');
    work = applyItems(work, unit.ok ? unit.allocations : []);
    expect(unitsToPack(work.session)).toBe(0);
    expect(checkScan(work.session, '8901234567893')).toMatchObject({
      ok: false,
      message: 'All TEA-250 are already packed',
    });
  });

  it('checks the GS1 batch against the picked batches', () => {
    const s = session([
      line({
        isBatchTracked: true,
        picked: 4,
        remaining: 4,
        batches: [
          { batchId: 'b1', batchNo: 'B1', expiresOn: null, picked: 3, packed: 0, remaining: 3 },
          { batchId: 'b2', batchNo: 'B2', expiresOn: null, picked: 1, packed: 0, remaining: 1 },
        ],
      }),
    ]);
    expect(checkScan(s, '(01)08901234567893(10)B9')).toMatchObject({
      ok: false,
      code: 'WRONG_BATCH',
    });
    const b2 = checkScan(s, '(01)08901234567893(10)B2');
    expect(b2).toMatchObject({ ok: true, batchNo: 'B2' });
    let work = applyItems(startPackage(fromSession(s), 'e'), b2.ok ? b2.allocations : []);
    expect(work.session.lines[0].batches[1].remaining).toBe(0);
    expect(checkScan(work.session, '(01)08901234567893(10)B2')).toMatchObject({
      code: 'OVER_PACK',
    });
    // Without a batch in the barcode the units go to the picked batches in order.
    const plain = checkScan(work.session, '8901234567893');
    expect(plain.ok && plain.allocations).toEqual([
      expect.objectContaining({ batchId: 'b1', qty: 1 }),
    ]);
    work = applyItems(work, plain.ok ? plain.allocations : []);
    expect(work.session.lines[0].remaining).toBe(2);
  });

  it('works out the expected weight with tare and the tolerance floor', () => {
    const s = session(bundleLines());
    const items = [
      {
        orderLineId: 'ol-1',
        skuId: 'sku-tea',
        skuCode: 'TEA-250',
        batchId: null,
        batchNo: null,
        qty: 7,
      },
      {
        orderLineId: 'ol-2',
        skuId: 'sku-cof',
        skuCode: 'COF-100',
        batchId: null,
        batchNo: null,
        qty: 1,
      },
      {
        orderLineId: 'ol-2',
        skuId: 'sku-mug',
        skuCode: 'MUG-1',
        batchId: null,
        batchNo: null,
        qty: 1,
      },
    ];
    // 7 × 250 + 100 + 300 + 150 tare = 2300; 5 % = 115 g.
    expect(expectedWeight(s, items, 150)).toEqual({ expectedG: 2300, minG: 2185, maxG: 2415 });
    // Small parcels: the 20 g floor wins (5 % of 250 is 12.5).
    expect(
      expectedWeight(
        s,
        items.slice(0, 1).map((i) => ({ ...i, qty: 1 })),
        0,
      ),
    ).toEqual({
      expectedG: 250,
      minG: 230,
      maxG: 270,
    });
    expect(weightCheck(2400, { expectedG: 2300, minG: 2185, maxG: 2415 })).toBe('ok');
    expect(weightCheck(2600, { expectedG: 2300, minG: 2185, maxG: 2415 })).toBe('out_of_tolerance');
    // An item without a weight on file: nothing to check.
    const noWeight = session([line({ unitWeightG: null })]);
    expect(expectedWeight(noWeight, items.slice(0, 1), 150)).toBeNull();
    expect(weightCheck(999, null)).toBe('unchecked');
  });

  it('applies box, weight, label and close; groups bundle components; flags split bundles', () => {
    let work = startPackage(fromSession(session(bundleLines())), 'evt-1');
    expect(
      lineGroups(work.session).map((g) => [g.bundle?.skuCode ?? null, g.lines.length]),
    ).toEqual([
      [null, 1],
      ['KIT-1', 2],
    ]);
    for (const code of ['18901234567890', '8901234567893', '8901234567800']) {
      const c = checkScan(work.session, code);
      work = applyItems(work, c.ok ? c.allocations : []);
    }
    expect(incompleteBundles(work.session, work.pkg!.items)).toEqual(['KIT-1']);
    const mug = checkScan(work.session, '8901234567817');
    work = applyItems(work, mug.ok ? mug.allocations : []);
    expect(incompleteBundles(work.session, work.pkg!.items)).toEqual([]);

    work = applyWeight(work, 2300, 'manual');
    // No box yet: 2150 expected, 2300 is outside 2042.5–2257.5 …
    expect(work.pkg!.weightStatus).toBe('out_of_tolerance');
    // … the box's tare brings it inside.
    work = applyBox(work, work.session.boxes[0]);
    expect(work.pkg).toMatchObject({
      boxCode: 'BOX-M',
      weightStatus: 'ok',
      weightSource: 'manual',
    });

    const label = {
      package: { id: 'pkg-1', ref: 'PKG-1', packageNo: 1, labelPrintedAt: '2026-12-19T10:00:00Z' },
      awb: 'AWB1',
      reprint: [],
    } as unknown as LabelResponse;
    work = applyLabel(work, label);
    expect(packageRef(work.pkg!)).toEqual({ packageId: 'pkg-1' });
    work = applyClose(work);
    expect(work.pkg).toBeNull();
    expect(work.closed).toEqual([
      { id: 'pkg-1', ref: 'PKG-1', packageNo: 1, awb: 'AWB1', units: 9, labelStale: false },
    ]);
    expect(work.session.complete).toBe(true);
    // A new box after printing makes the earlier label stale.
    expect(startPackage(work, 'evt-2').closed[0].labelStale).toBe(true);
  });

  it('matches AWBs against the manifest and moves them to scanned', () => {
    const m = {
      id: 'm1',
      manifestNo: 'MF-1',
      status: 'open',
      scannedCount: 0,
      pendingCount: 2,
      packages: [],
      pending: [
        {
          id: 'p1',
          ref: 'PKG-1',
          awb: 'AWB1',
          orderId: 'SO-1',
          orderNo: 'SO-1',
          packageNo: 1,
          packageCount: 1,
          closedAt: null,
        },
        {
          id: 'p2',
          ref: 'PKG-2',
          awb: 'AWB2',
          orderId: 'SO-2',
          orderNo: 'SO-2',
          packageNo: 1,
          packageCount: 1,
          closedAt: null,
        },
      ],
    } as unknown as ManifestDetail;
    expect(matchDispatch(m, ' awb1 ')).toMatchObject({ kind: 'pending', pkg: { id: 'p1' } });
    expect(matchDispatch(m, 'PKG-2')).toMatchObject({ kind: 'pending', pkg: { id: 'p2' } });
    expect(matchDispatch(m, 'AWB9')).toEqual({ kind: 'unknown' });
    const next = applyDispatchScan(m, 'p1', '2026-12-19T10:00:00Z', 'Asha');
    expect(next).toMatchObject({ scannedCount: 1, pendingCount: 1 });
    expect(matchDispatch(next, 'AWB1')).toMatchObject({ kind: 'scanned' });
  });
});
