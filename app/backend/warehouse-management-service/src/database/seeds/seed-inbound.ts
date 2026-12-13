import { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Ctx } from '../../common/request-context';
import { FilesService } from '../../files/files.service';
import { ExpectationsService } from '../../inbound/expectations.service';
import { GrnsService } from '../../inbound/grns.service';
import { PutawayService } from '../../inbound/putaway.service';
import { QcService } from '../../inbound/qc.service';
import { ReasonCode } from '../../setup/entities/reason-code.entity';
import { ReferenceDataService } from '../../setup/reasons/reference-data';
import { actorCtx } from './seed-operations';
import { SeedSetup } from './seed-setup';

/** 1×1 PNG used as the seeded QC damage photo. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

interface TaskRow {
  id: string;
  skuCode: string;
  qty: number;
  suggestedBinId: string | null;
  suggestions: { binId: string }[];
}

/**
 * P5 demo data (task.md §18 + P5): put-away rules, override / QC reason codes, and inbound
 * documents at every stage at BLR-WH1 — expected today (with an appointment), overdue, future
 * (one from CSV, one from the Books stub), a GRN mid-count, one waiting for excess approval,
 * one in QC, one part put away (with an override and a QC reject photo), one posted and
 * closed short, a blind receipt and a cancelled one. All through the services.
 */
export async function seedInbound(
  app: INestApplicationContext,
  organisationId: string,
  setup: SeedSetup,
): Promise<string> {
  const ds = app.get(DataSource);
  const refs = app.get(ReferenceDataService);
  const expectations = app.get(ExpectationsService);
  const grns = app.get(GrnsService);
  const qc = app.get(QcService);
  const putaway = app.get(PutawayService);
  const files = app.get(FilesService);
  const blr = setup.locations['BLR-WH1'];
  const sup = actorCtx(organisationId, 'sup.blr', [blr]);
  const mgr = actorCtx(organisationId, 'mgr.blr', [blr]);
  const qcUser = actorCtx(organisationId, 'qc.blr', [blr]);
  const picker = actorCtx(organisationId, 'pick.blr1', [blr]);
  const ops = actorCtx(organisationId, 'opshead', null);
  const sku = (code: string): string => {
    const found = setup.skus.find((s) => s.code === code);
    if (!found) throw new Error(`seed SKU ${code} missing`);
    return found.id;
  };

  for (const [kind, code, label, photo] of [
    ['override', 'bin_full', 'Suggested bin full', false],
    ['override', 'damaged', 'Suggested bin damaged', false],
    ['override', 'wrong_zone', 'Suggested bin in wrong zone', false],
    ['damage', 'qc_failed', 'Failed inbound QC', true],
  ] as const)
    await refs.create(mgr, ReasonCode, 'reason_code', { kind, code, label, requiresPhoto: photo });

  // Put-away rules (task.md §7.6): short-dated food to pick face A, home goods to bulk.
  const zones = setup.zones['BLR-WH1'];
  await putaway.createRule(ops, {
    locationId: blr,
    priority: 10,
    name: 'Short-dated food & supplements to pick face A',
    conditions: { batchTracked: true, expiryWithinDays: 120 },
    targetKind: 'zone',
    targetZoneId: zones['PCK-A'],
  });
  await putaway.createRule(ops, {
    locationId: blr,
    priority: 20,
    name: 'Home & kitchen to bulk',
    conditions: { category: 'Home & kitchen' },
    targetKind: 'zone',
    targetZoneId: zones['BLK'],
  });
  await putaway.createRule(ops, {
    locationId: blr,
    priority: 30,
    name: 'Electronics to pick face B',
    conditions: { itemClass: 'electronics' },
    targetKind: 'zone',
    targetZoneId: zones['PCK-B'],
  });

  const po = (
    referenceNo: string,
    vendorName: string,
    expectedOn: string,
    lines: [string, number][],
    extra: Partial<Parameters<ExpectationsService['create']>[1]> = {},
    ctx: Ctx = sup,
  ) =>
    expectations.create(ctx, {
      locationId: blr,
      kind: 'po',
      referenceNo,
      vendorName,
      expectedOn,
      lines: lines.map(([code, expectedQty]) => ({ skuId: sku(code), expectedQty })),
      ...extra,
    });
  const lineFor = async (grnId: string, code: string) => {
    const g = await grns.get(sup, grnId);
    return g.lines.find((l: { skuCode: string }) => l.skuCode === code) as { id: string };
  };
  /** Counts a line; batch-tracked SKUs get a batch and expiry, like a receiver would scan. */
  const count = async (grnId: string, code: string, qty: number, expiryDays = 400) => {
    const tracked = setup.skus.find((s) => s.code === code)!.batch;
    await grns.updateLine(sup, grnId, (await lineFor(grnId, code)).id, {
      receivedQty: qty,
      ...(tracked
        ? {
            batchNo: `${code.replace('-', '')}-${day(0).slice(2, 7).replace('-', '')}`,
            expiresOn: day(expiryDays),
          }
        : {}),
    });
  };
  const tasksOf = async (grnId: string): Promise<TaskRow[]> =>
    (await putaway.list(sup, { grn_id: grnId, page_size: 50 })).data as TaskRow[];

  // 1. Expected today, received, QC with a reject photo, posted, part put away.
  const e1 = await po(
    'PO-24-1001',
    'Glowleaf Labs Pvt Ltd',
    day(0),
    [
      ['SKN-001', 60],
      ['SKN-002', 48],
      ['HOM-001', 120],
      ['HAR-001', 72],
    ],
    { appointmentAt: `${day(0)}T05:30:00.000Z`, dock: 'D1' },
  );
  const g1 = await grns.create(sup, {
    locationId: blr,
    expectationId: e1.id,
    vehicleNo: 'KA01AB1234',
    docketNo: 'DKT-88412',
  });
  for (const [code, qty] of [
    ['SKN-001', 60],
    ['SKN-002', 48],
    ['HOM-001', 120],
    ['HAR-001', 72],
  ] as const)
    await count(g1.id, code, qty);
  await grns.completeCount(sup, g1.id);
  const photo = await files.upload(
    qcUser,
    { buffer: PIXEL, mimetype: 'image/png', originalname: 'seal-broken.png', size: PIXEL.length },
    { kind: 'photo', locationId: blr },
  );
  const queue = (await qc.list(qcUser, { location_id: blr, page_size: 50 })).data as {
    grnLineId: string;
    grnId: string;
    skuCode: string;
    receivedQty: number;
  }[];
  for (const item of queue.filter((q) => q.grnId === g1.id)) {
    const reject = item.skuCode === 'SKN-002' ? 3 : 0;
    await qc.result(qcUser, item.grnLineId, {
      acceptedQty: item.receivedQty - reject,
      rejectedQty: reject,
      reasonCode: reject ? 'qc_failed' : undefined,
      photoFileIds: reject ? [photo.id] : undefined,
      results: [
        { step: 'Seal intact', passed: reject === 0 },
        { step: 'Batch and expiry printed', passed: true },
      ],
      note: reject ? 'Three tubes with broken seals' : undefined,
    });
  }
  await grns.post(sup, g1.id);
  const t1 = await tasksOf(g1.id);
  const [first, second, third] = t1;
  await putaway.complete(picker, first.id, {
    lines: [{ toBinId: first.suggestedBinId!, qty: first.qty }],
  });
  const alt = second.suggestions.find((s) => s.binId !== second.suggestedBinId);
  if (alt)
    await putaway.complete(picker, second.id, {
      lines: [{ toBinId: alt.binId, qty: second.qty, overrideReason: 'bin_full' }],
    });
  if (third) await putaway.assign(sup, third.id, { userId: picker.actor.userId });

  // 2. Expected today, counting in progress (batches being captured).
  const e2 = await po('PO-24-1002', 'FitRoots Nutrition LLP', day(0), [
    ['NUT-001', 96],
    ['NUT-002', 48],
    ['FOD-001', 144],
  ]);
  const g2 = await grns.create(sup, {
    locationId: blr,
    expectationId: e2.id,
    vehicleNo: 'KA05MN7781',
  });
  await grns.addLine(sup, g2.id, {
    skuId: sku('NUT-001'),
    qty: 60,
    batchNo: 'FR-NUT1-2612',
    expiresOn: day(300),
    manufacturedOn: day(-30),
  });
  await grns.addLine(sup, g2.id, {
    skuId: sku('NUT-001'),
    qty: 36,
    batchNo: 'FR-NUT1-2701',
    expiresOn: day(330),
  });
  await grns.addLine(sup, g2.id, {
    skuId: sku('FOD-001'),
    qty: 100,
    batchNo: 'FR-FOD1-11',
    expiresOn: day(75),
  });

  // 3. ASN that arrived over the PO: excess waiting for the Manager.
  const e3 = await expectations.create(sup, {
    locationId: blr,
    kind: 'asn',
    referenceNo: 'ASN-24-0417',
    vendorName: 'HomeNest Traders',
    expectedOn: day(-1),
    lines: [
      { skuId: sku('HOM-002'), expectedQty: 100 },
      { skuId: sku('HOM-003'), expectedQty: 50 },
    ],
  });
  const g3 = await grns.create(sup, { locationId: blr, expectationId: e3.id, docketNo: 'HN-5521' });
  await count(g3.id, 'HOM-002', 130);
  await count(g3.id, 'HOM-003', 50);
  await grns.completeCount(sup, g3.id).catch(() => undefined); // → excess pending approval

  // 4. Electronics received three days ago, waiting in the QC queue.
  const e4 = await po('PO-24-0998', 'Voltix Accessories', day(-3), [
    ['ELE-001', 40],
    ['ELE-002', 24],
  ]);
  const g4 = await grns.create(sup, { locationId: blr, expectationId: e4.id });
  await count(g4.id, 'ELE-001', 40);
  await count(g4.id, 'ELE-002', 24);
  await grns.completeCount(sup, g4.id);

  // 5. Received short, fully put away, PO closed short with a reason.
  const e5 = await po('PO-24-0990', 'Threadline Apparel', day(-5), [
    ['APP-001', 80],
    ['HOM-004', 30],
  ]);
  const g5 = await grns.create(sup, { locationId: blr, expectationId: e5.id });
  await count(g5.id, 'APP-001', 72);
  await count(g5.id, 'HOM-004', 30);
  await grns.post(sup, g5.id);
  for (const t of await tasksOf(g5.id))
    await putaway.complete(picker, t.id, { lines: [{ toBinId: t.suggestedBinId!, qty: t.qty }] });
  await expectations.close(mgr, e5.id, {
    reasonCode: 'supplier_short',
    note: '8 tees back-ordered',
  });

  // 6. Overdue: nothing arrived. 7–8. Future: CSV import and the Books stub.
  await po('PO-24-0985', 'Glowleaf Labs Pvt Ltd', day(-2), [
    ['SKN-003', 36],
    ['SKN-004', 36],
  ]);
  await expectations.import(sup, {
    locationId: blr,
    csv: [
      'reference_no,kind,vendor,expected_on,sku_code,expected_qty,unit_cost_paise',
      `PO-24-1010,po,Curlcraft Haircare,${day(2)},HAR-002,60,`,
      `PO-24-1010,po,Curlcraft Haircare,${day(2)},HAR-003,60,`,
      `ASN-24-0420,asn,FitRoots Nutrition LLP,${day(5)},NUT-003,120,`,
    ].join('\n'),
  });
  await expectations.onPurchaseOrderApproved(ops, {
    eventId: 'seed-books-po-1015',
    locationCode: 'BLR-WH1',
    poNumber: 'PO-24-1015',
    vendorName: 'Voltix Accessories',
    expectedOn: day(3),
    lines: [
      { skuCode: 'ELE-003', qty: 50 },
      { skuCode: 'ELE-004', qty: 50 },
    ],
  });
  await expectations.markOverdue(organisationId);

  // 9. Blind receipt (vendor sent goods with no PO), posted, waiting for put-away.
  const g9 = await grns.create(sup, {
    locationId: blr,
    vendorName: 'HomeNest Traders',
    notes: 'Samples delivered without a PO',
  });
  await grns.addLine(sup, g9.id, { skuId: sku('HOM-005'), qty: 12 });
  await grns.post(sup, g9.id);

  // 10. Cancelled before counting.
  const g10 = await grns.create(sup, { locationId: blr, docketNo: 'WRONG-ADDR-12' });
  await grns.cancel(sup, g10.id, 'Consignment meant for DEL-WH2');

  // DEL-WH2: one expected receipt for tomorrow.
  const del = setup.locations['DEL-WH2'];
  await expectations.create(actorCtx(organisationId, 'mgr.del', [del]), {
    locationId: del,
    kind: 'po',
    referenceNo: 'PO-24-2001',
    vendorName: 'Glowleaf Labs Pvt Ltd',
    expectedOn: day(1),
    lines: [{ skuId: sku('SKN-001'), expectedQty: 200 }],
  });

  const [counts] = await ds.query(
    `SELECT (SELECT count(*)::int FROM wms.inbound_expectations WHERE organisation_id = $1) AS expectations,
            (SELECT count(*)::int FROM wms.grns WHERE organisation_id = $1) AS grns,
            (SELECT count(*)::int FROM wms.putaway_tasks WHERE organisation_id = $1) AS tasks`,
    [organisationId],
  );
  return `${counts.expectations} expected receipts, ${counts.grns} GRNs, ${counts.tasks} put-away tasks, 3 put-away rules`;
}
