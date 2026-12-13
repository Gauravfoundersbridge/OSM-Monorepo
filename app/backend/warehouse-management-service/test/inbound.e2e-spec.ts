/**
 * P5 inbound against a real PostgreSQL (P5-QA-01, acceptance scenario 2): a PO for 10 SKUs,
 * 8 full / 1 short / 1 excess beyond tolerance (Manager approval), batch + expiry on 3 SKUs,
 * QC rejecting 5 units with a photo, GRN post with Books events, put-away by rules with one
 * override and one split, and the ledger states received / qc_hold / available / damaged.
 * Plus: blind GRN against a closed PO, case barcodes, CSV import, Books stub idempotency.
 * Uses its own throwaway database `wms_it_inbound`; skipped without a database password.
 */
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { WMS_ROLE_PERMISSIONS, WmsRole } from '@oms/shared-types';
import { AuditService } from '../src/audit/audit.service';
import { SkusService } from '../src/catalogue/skus/skus';
import { Ctx, systemCtx } from '../src/common/request-context';
import { WMS_ENTITIES } from '../src/database/entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../src/database/migrations';
import { ExpectationsService } from '../src/inbound/expectations.service';
import { GrnsService } from '../src/inbound/grns.service';
import { PutawayService } from '../src/inbound/putaway.service';
import { QcService } from '../src/inbound/qc.service';
import { InventoryQueryService } from '../src/inventory/inventory-query.service';
import { LedgerService } from '../src/inventory/ledger/ledger.service';
import { OutboxService } from '../src/outbox/outbox.service';
import { BinTypesService } from '../src/setup/bin-types/bin-types';
import { BinsService } from '../src/setup/bins/bins.service';
import { QcChecklist } from '../src/setup/entities/qc-checklist.entity';
import { ReasonCode } from '../src/setup/entities/reason-code.entity';
import { ReferenceDataService } from '../src/setup/reasons/reference-data';
import { WarehousesService } from '../src/setup/warehouses/warehouses.service';
import { ZonesService } from '../src/setup/zones/zones';

function loadEnv(): void {
  const file = join(__dirname, '..', '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadEnv();

const DB = 'wms_it_inbound';
const ORG = '00000000-0000-4000-8000-00000000c001';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

const USERS = {
  sup: '00000000-0000-4000-8000-0000000000c1',
  mgr: '00000000-0000-4000-8000-0000000000c2',
  qc: '00000000-0000-4000-8000-0000000000c3',
  floor: '00000000-0000-4000-8000-0000000000c4',
};

function actor(userId: string, role: WmsRole): Ctx {
  return {
    organisationId: ORG,
    actor: {
      userId,
      employeeCode: role,
      displayName: role,
      organisationId: ORG,
      roles: [role],
      permissions: [...WMS_ROLE_PERMISSIONS[role]],
      locationIds: null,
    },
  };
}

const errorOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected the call to fail');
};

suite('inbound: expectations, GRN, QC, put-away (PostgreSQL)', () => {
  let ds: DataSource;
  let expectations: ExpectationsService;
  let grns: GrnsService;
  let qc: QcService;
  let putaway: PutawayService;
  let dashboard: InventoryQueryService;
  let close: () => Promise<void>;
  const sys = systemCtx(ORG);
  const sup = actor(USERS.sup, 'supervisor');
  const mgr = actor(USERS.mgr, 'warehouse_manager');
  const qcUser = actor(USERS.qc, 'qc');
  const floor = actor(USERS.floor, 'floor');
  const ids: Record<string, string> = {};
  const skuIds: string[] = [];

  const stateQty = async (skuId: string, state: string): Promise<number> =>
    (
      await ds.query(
        `SELECT coalesce(sum(qty), 0)::float AS q FROM wms.inventory_items WHERE location_id = $1 AND sku_id = $2 AND state = $3`,
        [ids.loc, skuId, state],
      )
    )[0].q;
  const events = async (type: string) =>
    (
      await ds.query(
        `SELECT payload FROM wms.outbox_events WHERE event_type = $1 ORDER BY occurred_at, created_at`,
        [type],
      )
    ).map((r: { payload: Record<string, unknown> }) => r.payload);
  const invariants = async () =>
    ds.query(`SELECT * FROM wms.check_invariants($1)`, [ORG]) as Promise<unknown[]>;

  beforeAll(async () => {
    const admin = new DataSource({ ...pg, database: process.env.POSTGRES_DATABASE ?? 'oms' });
    await admin.initialize();
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.destroy();

    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          ...pg,
          database: DB,
          entities: WMS_ENTITIES,
          migrations: WMS_MIGRATIONS,
          migrationsTableName: WMS_MIGRATIONS_TABLE,
          migrationsRun: true,
          synchronize: false,
          extra: { max: 10 },
        }),
      ],
      providers: [
        AuditService,
        OutboxService,
        LedgerService,
        InventoryQueryService,
        ExpectationsService,
        GrnsService,
        QcService,
        PutawayService,
        WarehousesService,
        ZonesService,
        BinTypesService,
        BinsService,
        ReferenceDataService,
        SkusService,
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    close = () => app.close();
    ds = app.get(DataSource);
    expectations = app.get(ExpectationsService);
    grns = app.get(GrnsService);
    qc = app.get(QcService);
    putaway = app.get(PutawayService);
    dashboard = app.get(InventoryQueryService);

    await ds.query(
      `INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'ITI', 'Inbound tenant')`,
      [ORG],
    );
    const refs = app.get(ReferenceDataService);
    for (const [kind, code, photo] of [
      ['close_short', 'supplier_short', false],
      ['override', 'bin_full', false],
      ['override', 'wrong_zone', false],
      ['damage', 'qc_failed', true],
      ['hold', 'quality_complaint', false],
    ] as const)
      await refs.create(sys, ReasonCode, 'reason_code', {
        kind,
        code,
        label: code,
        requiresPhoto: photo,
      });
    await refs.create(sys, QcChecklist, 'qc_checklist', {
      itemClass: 'cosmetic',
      name: 'Cosmetics QC',
      steps: [{ step: 'Seal intact', type: 'pass_fail', photoRequired: true }],
    });

    const wh = app.get(WarehousesService);
    ids.loc = (await wh.create(sys, { code: 'ITI-WH', name: 'Inbound WH', kind: 'warehouse' })).id;
    const zones = app.get(ZonesService);
    const zone = (code: string, kind: 'receiving' | 'pick' | 'bulk' | 'damaged' | 'quarantine') =>
      zones.create(sys, { locationId: ids.loc, code, name: code, kind });
    const rcv = await zone('RCV', 'receiving');
    const pck = await zone('PCK', 'pick');
    const blk = await zone('BLK', 'bulk');
    const dmg = await zone('DMG', 'damaged');
    ids.zoneBulk = blk.id;
    const types = app.get(BinTypesService);
    const shelf = await types.create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 30,
    });
    const floorType = await types.create(sys, {
      code: 'FLOOR',
      name: 'Floor',
      kind: 'floor',
      capacityMeasure: 'units',
      defaultCapacityUnits: 100000,
    });
    const bins = app.get(BinsService);
    const make = (zoneId: string, typeId: string, n: number, mixed: boolean) =>
      bins.bulkCreate(sys, {
        locationId: ids.loc,
        zoneId,
        binTypeId: typeId,
        aisles: { from: 1, to: 1 },
        racks: { from: 1, to: 1 },
        shelves: { from: 'A', to: 'A' },
        bins: { from: 1, to: n },
        mixedSkuAllowed: mixed,
        mixedBatchAllowed: mixed,
      });
    await make(rcv.id, floorType.id, 1, true);
    await make(pck.id, shelf.id, 14, false);
    await make(blk.id, floorType.id, 2, true);
    await make(dmg.id, floorType.id, 1, true);
    for (const b of await ds.query(`SELECT id, code FROM wms.bins WHERE location_id = $1`, [
      ids.loc,
    ]))
      ids[b.code] = b.id;

    const skus = app.get(SkusService);
    for (let i = 1; i <= 10; i++) {
      const batch = i <= 3; // SKU 1–3: batch + expiry (supplements)
      const cosmetic = i === 4; // SKU 4: cosmetic → QC
      skuIds.push(
        (
          await skus.create(sys, {
            code: `ITI-${String(i).padStart(2, '0')}`,
            name: `Inbound SKU ${i}`,
            category: i === 10 ? 'Bulky' : 'Test',
            itemClass: batch ? 'supplement' : cosmetic ? 'cosmetic' : 'general',
            standardCostPaise: String(1000 * i),
            isBatchTracked: batch,
            isExpiryTracked: batch,
            weightG: i === 9 ? undefined : 100,
            barcodes:
              i === 5
                ? [
                    { barcode: '8900000000051', kind: 'unit', qtyPer: 1 },
                    { barcode: '8910000000051', kind: 'case', qtyPer: 12 },
                  ]
                : [
                    {
                      barcode: `89000000000${String(i).padStart(2, '0')}`,
                      kind: 'unit',
                      qtyPer: 1,
                    },
                  ],
          } as never)
        ).id,
      );
    }
    // Bulky goods go to bulk by rule (task.md §7.6 "zone by category").
    await putaway.createRule(sys, {
      locationId: ids.loc,
      priority: 10,
      name: 'Bulky to bulk',
      conditions: { category: 'Bulky' },
      targetKind: 'zone',
      targetZoneId: ids.zoneBulk,
    });
    for (const [userId, role] of [
      [USERS.sup, 'supervisor'],
      [USERS.mgr, 'warehouse_manager'],
      [USERS.floor, 'floor'],
    ])
      await ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [ORG, userId, role, role, ids.loc],
      );
  }, 120_000);

  afterAll(async () => close?.());

  it('runs scenario 2: PO → GRN → excess approval → QC → post → put-away', async () => {
    const po = await expectations.create(sup, {
      locationId: ids.loc,
      kind: 'po',
      referenceNo: 'PO-IT-001',
      vendorName: 'Acme Supplies',
      expectedOn: new Date().toISOString().slice(0, 10),
      lines: skuIds.map((skuId, i) => ({
        skuId,
        expectedQty: i === 9 ? 40 : 10,
        unitCostPaise: String(900 * (i + 1)),
      })),
    });
    const grn = await grns.create(sup, { locationId: ids.loc, expectationId: po.id });
    expect(grn).toMatchObject({ isBlind: false, lines: 10, receivingBinCode: 'RCV-01-01-A-1' });

    let detail = await grns.get(sup, grn.id);
    const lineOf = (i: number) =>
      detail.lines.find((l: { skuId: string }) => l.skuId === skuIds[i])!;
    // 8 full (SKU 1–4, 6–8, 10), 1 short (SKU 9: 7 of 10), 1 excess (SKU 5: 12 + 3 = 15 of 10).
    for (const i of [0, 1, 2, 3, 5, 6, 7])
      await grns.updateLine(sup, grn.id, lineOf(i).id, { receivedQty: 10 });
    await grns.updateLine(sup, grn.id, lineOf(9).id, { receivedQty: 40 });
    await grns.updateLine(sup, grn.id, lineOf(8).id, { receivedQty: 7, unitWeightG: 250 });
    const scan = await grns.addLine(sup, grn.id, { barcode: '8910000000051' }); // case of 12
    expect(scan.unitsAdded).toBe(12);
    await grns.addLine(sup, grn.id, { barcode: '8900000000051', qty: 3 });

    // Excess beyond the 5% tolerance blocks the count until a Manager approves.
    expect(await errorOf(grns.completeCount(sup, grn.id))).toMatch(/^EXCESS_APPROVAL_REQUIRED/);
    expect((await grns.get(sup, grn.id)).excessStatus).toBe('pending');
    expect(await errorOf(grns.decideExcess(sup, grn.id, true))).toMatch(/^SELF_APPROVAL/);
    await grns.decideExcess(mgr, grn.id, true, 'Vendor sent a full case');

    // Batch and expiry are required on the 3 supplement SKUs.
    expect(await errorOf(grns.completeCount(sup, grn.id))).toMatch(/^BATCH_REQUIRED/);
    detail = await grns.get(sup, grn.id);
    for (const i of [0, 1, 2])
      await grns.updateLine(sup, grn.id, lineOf(i).id, {
        batchNo: `IT-B${i + 1}`,
        expiresOn: `2027-0${i + 3}-01`,
      });
    // Editing lines resets the approval: approve again, then the count completes.
    await grns.decideExcess(mgr, grn.id, true);
    const booked = await grns.completeCount(sup, grn.id);
    expect(booked).toMatchObject({ status: 'qc_pending', qcLines: 1 });
    const mid = (await dashboard.dashboard(sup, ids.loc)).inbound;
    expect(mid).toMatchObject({
      expectedToday: 1,
      expectedTodayQty: 130,
      receivedTodayQty: 132,
      qcPending: 1,
    });

    // Sample weigh filled the missing SKU weight and flagged it.
    const [weighed] = await ds.query(
      `SELECT weight_g, weight_needs_review FROM wms.skus WHERE id = $1`,
      [skuIds[8]],
    );
    expect(weighed).toEqual({ weight_g: 250, weight_needs_review: true });

    // Ledger states after the receipt: received at the dock, cosmetic in qc_hold. Nothing sellable.
    expect(await stateQty(skuIds[0], 'received')).toBe(10);
    expect(await stateQty(skuIds[3], 'qc_hold')).toBe(10);
    expect(await stateQty(skuIds[4], 'received')).toBe(15);
    expect(await stateQty(skuIds[0], 'available')).toBe(0);
    const [{ batches }] = await ds.query(
      `SELECT count(*)::int AS batches FROM wms.batches WHERE source_grn_id = $1`,
      [grn.id],
    );
    expect(batches).toBe(3);
    expect(await errorOf(grns.post(sup, grn.id))).toMatch(/^QC_INCOMPLETE/);

    // QC: 5 fail with a photo → damaged bin; reason requires a photo.
    const queue = await qc.list(qcUser, { location_id: ids.loc });
    expect(queue.data).toHaveLength(1);
    const qcLine = (queue.data[0] as { grnLineId: string }).grnLineId;
    expect(
      await errorOf(
        qc.result(qcUser, qcLine, { acceptedQty: 5, rejectedQty: 5, reasonCode: 'qc_failed' }),
      ),
    ).toMatch(/photo/);
    const [photo] = await ds.query(
      `INSERT INTO wms.files (organisation_id, location_id, kind, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, 'photo', 'it/qc-1.jpg', 'image/jpeg', 10, 'x') RETURNING id`,
      [ORG, ids.loc],
    );
    expect(
      await errorOf(
        qc.result(qcUser, qcLine, { acceptedQty: 5, rejectedQty: 4, reasonCode: 'qc_failed' }),
      ),
    ).toMatch(/must equal/);
    const result = await qc.result(qcUser, qcLine, {
      acceptedQty: 5,
      rejectedQty: 5,
      reasonCode: 'qc_failed',
      photoFileIds: [photo.id],
      results: [{ step: 'Seal intact', passed: false }],
    });
    expect(result).toMatchObject({
      outcome: 'partial',
      grnStatus: 'qc_done',
      rejectBinCode: 'DMG-01-01-A-1',
    });
    expect(await stateQty(skuIds[3], 'damaged')).toBe(5);
    expect(await stateQty(skuIds[3], 'received')).toBe(5);
    expect(await events('wms.grn.qc_completed')).toHaveLength(1);

    // Post: Books event, debit note (5 rejected + 3 short), one put-away task per accepted line.
    const posted = await grns.post(sup, grn.id);
    expect(posted.status).toBe('putaway_pending');
    expect(posted.putawayTasks).toHaveLength(10);
    const [grnPosted] = await events('wms.grn.posted');
    expect(grnPosted).toMatchObject({
      grnNo: expect.stringMatching(/^GRN-ITI-WH-/),
      referenceNo: 'PO-IT-001',
    });
    const debit = (await events('wms.grn.debit_note_requested'))[0] as {
      lines: { rejectedQty: number; shortQty: number }[];
    };
    expect(debit.lines.map((l) => [l.rejectedQty, l.shortQty]).sort()).toEqual([
      [0, 3],
      [5, 0],
    ]);
    const [po1] = await ds.query(`SELECT status FROM wms.inbound_expectations WHERE id = $1`, [
      po.id,
    ]);
    expect(po1.status).toBe('partially_received');

    // Put-away follows rules: bulky SKU 10 → bulk zone; others → empty pick faces.
    const tasks = (await putaway.list(floor, { grn_id: grn.id, page_size: 50 })).data as {
      id: string;
      skuId: string;
      qty: number;
      suggestedBinCode: string;
      suggestedBinId: string;
    }[];
    const taskOf = (i: number) => tasks.find((t) => t.skuId === skuIds[i])!;
    expect(taskOf(9).suggestedBinCode).toMatch(/^BLK-/);
    expect(taskOf(0).suggestedBinCode).toMatch(/^PCK-/);

    // Override without a reason is refused; with a reason it posts.
    const t1 = taskOf(0);
    const other = Object.entries(ids).find(
      ([code, id]) =>
        code.startsWith('PCK-') &&
        id !== t1.suggestedBinId &&
        !tasks.some((t) => t.suggestedBinId === id),
    )!;
    expect(
      await errorOf(putaway.complete(floor, t1.id, { lines: [{ toBinId: other[1], qty: 10 }] })),
    ).toMatch(/^OVERRIDE_REASON_REQUIRED/);
    await putaway.complete(floor, t1.id, {
      lines: [{ toBinId: other[1], qty: 10, overrideReason: 'bin_full' }],
    });
    // Excess SKU 5 (15 units) split: 10 to its suggestion, 5 to bulk with a reason; replay is a no-op.
    const t5 = taskOf(4);
    await putaway.complete(floor, t5.id, {
      lines: [{ toBinId: t5.suggestedBinId, qty: 10 }],
      clientEventId: 'it-split-1',
    });
    const replay = await putaway.complete(floor, t5.id, {
      lines: [{ toBinId: t5.suggestedBinId, qty: 10 }],
      clientEventId: 'it-split-1',
    });
    expect(replay).toMatchObject({ replayed: true });
    expect(
      await errorOf(
        putaway.complete(floor, t5.id, {
          lines: [{ toBinId: ids['BLK-01-01-A-2'], qty: 6, overrideReason: 'wrong_zone' }],
        }),
      ),
    ).toMatch(/Only 5 left/);
    await putaway.complete(floor, t5.id, {
      lines: [{ toBinId: ids['BLK-01-01-A-2'], qty: 5, overrideReason: 'wrong_zone' }],
    });
    for (const t of tasks.filter((x) => x.id !== t1.id && x.id !== t5.id))
      await putaway.complete(floor, t.id, { lines: [{ toBinId: t.suggestedBinId, qty: t.qty }] });

    expect((await grns.get(sup, grn.id)).status).toBe('posted');
    // List screens: filters, search and the per-document totals.
    const grnList = await grns.list(sup, {
      location_id: ids.loc,
      q: 'GRN-ITI',
      state_group: 'closed',
    });
    expect(grnList.data[0]).toMatchObject({ status: 'posted', receivedQty: 132, rejectedQty: 5 });
    const poList = await expectations.list(sup, { location_id: ids.loc, q: 'PO-IT-001' });
    expect(poList.data[0]).toMatchObject({ status: 'partially_received', lines: 10, grnCount: 1 });
    expect((await qc.list(qcUser, { status: 'done' })).meta.total).toBe(1);
    expect((await putaway.list(floor, { state_group: 'open' })).meta.total).toBe(0);
    expect(await stateQty(skuIds[0], 'available')).toBe(10);
    expect(await stateQty(skuIds[4], 'available')).toBe(15);
    expect(await stateQty(skuIds[0], 'received')).toBe(0);
    const [summary] = await ds.query(
      `SELECT sellable_available_qty::float AS q FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
      [ids.loc, skuIds[3]],
    );
    expect(summary.q).toBe(5);
    expect(await events('wms.putaway.completed')).toHaveLength(11);
    const after = (await dashboard.dashboard(sup, ids.loc)).inbound;
    expect(after).toMatchObject({ qcPending: 0, putawayOpen: 0, putawayAgeing: { tasks: 0 } });
    expect(await invariants()).toEqual([]);
  }, 120_000);

  it('closes a PO short; a later GRN against it is blind and flagged', async () => {
    const [po] = await ds.query(
      `SELECT id FROM wms.inbound_expectations WHERE reference_no = 'PO-IT-001'`,
    );
    const closed = await expectations.close(mgr, po.id, { reasonCode: 'supplier_short' });
    expect(closed).toMatchObject({ status: 'closed', shortLines: 1 });
    const blind = await grns.create(sup, { locationId: ids.loc, expectationId: po.id });
    expect(blind).toMatchObject({ isBlind: true, blindReason: 'closed_expectation', lines: 0 });
    await grns.addLine(sup, blind.id, { skuId: skuIds[5], qty: 4 });
    const posted = await grns.post(sup, blind.id); // no QC: counts and posts in one step
    expect(posted.status).toBe('putaway_pending');
    const cancelled = await grns.create(sup, { locationId: ids.loc });
    expect(cancelled.blindReason).toBe('no_expectation');
    await grns.cancel(sup, cancelled.id, 'Truck turned away');
    expect(await errorOf(grns.cancel(sup, blind.id, 'too late'))).toMatch(/^INVALID_STATUS/);
    expect(await invariants()).toEqual([]);
  }, 60_000);

  it('imports expectations from CSV (dry run, row errors) and takes Books POs once', async () => {
    const csv = [
      'reference_no,kind,vendor,expected_on,sku_code,expected_qty,unit_cost_paise',
      'PO-CSV-1,po,Vendor A,2030-01-10,ITI-01,20,1500',
      'PO-CSV-1,po,Vendor A,2030-01-10,ITI-02,30,',
      'PO-CSV-2,asn,Vendor B,2030-01-11,ITI-03,5,700',
    ].join('\n');
    const dry = await expectations.import(sup, { locationId: ids.loc, csv, dryRun: true });
    expect(dry).toMatchObject({ expectations: 2, lines: 3, problems: [], created: [] });
    const bad = await expectations.import(sup, {
      locationId: ids.loc,
      csv: `${csv}\nPO-CSV-3,po,V,2030-13-01x,NOPE,0,`,
    });
    expect(bad.created).toEqual([]);
    expect(bad.problems[0]).toMatchObject({ row: 5 });
    const done = await expectations.import(sup, { locationId: ids.loc, csv });
    expect(done.created).toHaveLength(2);

    const event = {
      eventId: 'books-evt-1',
      locationCode: 'ITI-WH',
      poNumber: 'PO-BOOKS-9',
      expectedOn: '2030-02-01',
      lines: [{ skuCode: 'ITI-06', qty: 12, unitCostPaise: '4500' }],
    };
    const first = await expectations.onPurchaseOrderApproved(sys, event);
    const again = await expectations.onPurchaseOrderApproved(sys, event);
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({ duplicate: true, id: first.id });

    const overdue = await expectations.create(sup, {
      locationId: ids.loc,
      kind: 'asn',
      referenceNo: 'ASN-LATE',
      expectedOn: '2020-01-01',
      lines: [{ skuId: skuIds[6], expectedQty: 1 }],
    });
    expect((await expectations.get(sup, overdue.id)).status).toBe('overdue');
    // The truck turns up late: receiving clears overdue, and the hourly job leaves it alone.
    await grns.create(sup, { locationId: ids.loc, expectationId: overdue.id });
    expect((await expectations.get(sup, overdue.id)).status).toBe('expected');
    await expectations.markOverdue(ORG);
    expect((await expectations.get(sup, overdue.id)).status).toBe('expected');
  }, 60_000);
});
