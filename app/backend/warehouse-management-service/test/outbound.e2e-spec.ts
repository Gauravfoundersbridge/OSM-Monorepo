/**
 * P7 outbound I against a real PostgreSQL: OMS stub events → ready list with stock check,
 * return to OMS releasing the reservation, wave preview / create / release (FEFO with the
 * channel minimum shelf life, scenario 10; single / batch / cluster lists, scenario 3),
 * scan-validated pick confirmation, short pick → count task + hold + event, OMS cancel after
 * release, invariants. Uses its own throwaway database `wms_it_outbound`; skipped without a
 * database password.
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
import { LedgerService } from '../src/inventory/ledger/ledger.service';
import { ReservationsService } from '../src/inventory/reservations/reservations.service';
import { StockCommandsService } from '../src/inventory/stock-commands.service';
import { OmsEventsService } from '../src/outbound/oms-events.service';
import { OutboundSetupService } from '../src/outbound/outbound-setup.service';
import { PickingService } from '../src/outbound/picking.service';
import { ReadyService } from '../src/outbound/ready.service';
import { WavesService } from '../src/outbound/waves.service';
import { OutboxService } from '../src/outbox/outbox.service';
import { BinTypesService } from '../src/setup/bin-types/bin-types';
import { BinsService } from '../src/setup/bins/bins.service';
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

const DB = 'wms_it_outbound';
const ORG = '00000000-0000-4000-8000-00000000d001';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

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

type ReadyRow = { orderId: string; stockCheck: string; status: string };

const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

suite('outbound I: ready list, waves, picking (PostgreSQL)', () => {
  let ds: DataSource;
  let ledger: LedgerService;
  let reservations: ReservationsService;
  let oms: OmsEventsService;
  let ready: ReadyService;
  let waves: WavesService;
  let picking: PickingService;
  let setupSvc: OutboundSetupService;
  let close: () => Promise<void>;
  const sys = systemCtx(ORG);
  const sup = actor('00000000-0000-4000-8000-0000000000d1', 'supervisor');
  const picker = actor('00000000-0000-4000-8000-0000000000d2', 'floor');
  const ids: Record<string, string> = {};
  let eventNo = 0;

  const receive = (skuId: string, binCode: string, qty: number, batchId?: string) =>
    ledger.post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: `IT-${Math.random()}`,
      actorUserId: null,
      lines: [{ skuId, batchId, toBinId: ids[binCode], toState: 'available', qty }],
    });
  const stateQty = async (skuId: string, state: string, binCode?: string): Promise<number> =>
    (
      await ds.query(
        `SELECT coalesce(sum(i.qty), 0)::float AS q FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
          WHERE i.location_id = $1 AND i.sku_id = $2 AND i.state = $3 AND ($4::text IS NULL OR b.code = $4)`,
        [ids.loc, skuId, state, binCode ?? null],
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

  /** Plays OMS: reserves each line through WMS, then sends `oms.order.allocated`. */
  const allocate = async (
    orderId: string,
    lines: [string, number][],
    extra: Record<string, unknown> = {},
    reserve = true,
  ) => {
    const payloadLines = [];
    for (const [i, [skuId, qty]] of lines.entries()) {
      const orderLineId = `${orderId}-L${i + 1}`;
      if (reserve)
        await reservations.reserve(sys, {
          locationId: ids.loc,
          skuId,
          qty,
          ownerKind: 'order_line',
          ownerId: orderLineId,
          expiresAt: null,
        });
      payloadLines.push({ orderLineId, skuId, qty });
    }
    eventNo += 1;
    return oms.handle(sys, {
      id: `evt-${eventNo}`,
      type: 'oms.order.allocated',
      data: {
        orderId,
        orderNo: orderId,
        locationId: ids.loc,
        courier: { courierAccountId: 'DEL' },
        channelId: 'web',
        cutoffAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
        lines: payloadLines,
        ...extra,
      },
    });
  };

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
        ReservationsService,
        StockCommandsService,
        PickingService,
        ReadyService,
        WavesService,
        OutboundSetupService,
        OmsEventsService,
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
    ledger = app.get(LedgerService);
    reservations = app.get(ReservationsService);
    oms = app.get(OmsEventsService);
    ready = app.get(ReadyService);
    waves = app.get(WavesService);
    picking = app.get(PickingService);
    setupSvc = app.get(OutboundSetupService);

    await ds.query(
      `INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'ITX', 'Outbound tenant')`,
      [ORG],
    );
    const refs = app.get(ReferenceDataService);
    for (const [kind, code] of [
      ['short_pick', 'not_found'],
      ['return_to_oms', 'unfulfillable'],
    ] as const)
      await refs.create(sys, ReasonCode, 'reason_code', { kind, code, label: code });

    ids.loc = (
      await app
        .get(WarehousesService)
        .create(sys, { code: 'ITX-WH', name: 'Outbound WH', kind: 'warehouse' })
    ).id;
    const zones = app.get(ZonesService);
    const pck = await zones.create(sys, {
      locationId: ids.loc,
      code: 'PCK',
      name: 'Pick',
      kind: 'pick',
      pickSequenceStart: 1000,
    });
    const shelf = await app.get(BinTypesService).create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 1000,
    });
    await app.get(BinsService).bulkCreate(sys, {
      locationId: ids.loc,
      zoneId: pck.id,
      binTypeId: shelf.id,
      aisles: { from: 1, to: 1 },
      racks: { from: 1, to: 1 },
      shelves: { from: 'A', to: 'A' },
      bins: { from: 1, to: 9 },
      mixedSkuAllowed: true,
      mixedBatchAllowed: true,
    });
    for (const b of await ds.query(`SELECT id, code FROM wms.bins WHERE location_id = $1`, [
      ids.loc,
    ]))
      ids[b.code.replace('PCK-01-01-A-', 'B')] = b.id;

    const skus = app.get(SkusService);
    const sku = async (code: string, batch = false) =>
      (
        await skus.create(sys, {
          code,
          name: code,
          category: 'Test',
          itemClass: batch ? 'supplement' : 'general',
          standardCostPaise: '1000',
          isBatchTracked: batch,
          isExpiryTracked: batch,
          barcodes: [
            {
              barcode: `89000000${code.length}${code.charCodeAt(code.length - 1)}`,
              kind: 'unit',
              qtyPer: 1,
            },
          ],
        })
      ).id;
    ids.A = await sku('ITX-A');
    ids.B = await sku('ITX-B');
    ids.C = await sku('ITX-C');
    ids.V = await sku('ITX-V', true);

    await receive(ids.A, 'B1', 20);
    await receive(ids.A, 'B5', 10);
    await receive(ids.B, 'B2', 5);
    await receive(ids.C, 'B3', 5);
    const commands = app.get(StockCommandsService);
    const batch = async (no: string, expires: string) =>
      (
        await commands.createBatch(sys, {
          skuId: ids.V,
          batchNo: no,
          expiresOn: expires,
          unitCostPaise: '500',
        })
      ).id;
    ids.vSoon = await batch('V-SOON', day(20));
    ids.vMid = await batch('V-MID', day(120));
    ids.vLate = await batch('V-LATE', day(400));
    await receive(ids.V, 'B8', 10, ids.vLate);
    await receive(ids.V, 'B7', 10, ids.vMid);
    await receive(ids.V, 'B6', 10, ids.vSoon);
    await setupSvc.createTotes(sys, { locationId: ids.loc, codes: ['T-1', 'T-2', 'T-3'] });
  }, 60_000);

  afterAll(async () => {
    await close?.();
  });

  it('builds the ready list from oms.order.allocated, idempotent on the event id, with a stock check', async () => {
    const first = await allocate('ORD-1', [[ids.A, 2]]);
    expect(first).toMatchObject({ result: 'applied', orderId: 'ORD-1' });
    const dup = await oms.handle(sys, {
      id: 'evt-1',
      type: 'oms.order.allocated',
      data: { orderId: 'ORD-1', locationId: ids.loc, lines: [] },
    });
    expect(dup.result).toBe('duplicate');
    await allocate('ORD-NR', [[ids.B, 1]], {}, false); // OMS did not reserve in WMS
    const list = await ready.list(sup, { location_id: ids.loc });
    const byId = Object.fromEntries((list.data as ReadyRow[]).map((o: ReadyRow) => [o.orderId, o]));
    expect(byId['ORD-1']).toMatchObject({ status: 'ready', lineCount: 1, stockCheck: 'ok' });
    expect(byId['ORD-NR'].stockCheck).toBe('not_reserved');
    expect(list.summary).toMatchObject({ orders: 2, notReserved: 1 });
  });

  it('return to OMS needs a reason and releases the reservation', async () => {
    expect(await errorOf(ready.returnToOms(sup, 'ORD-1', { reasonCode: 'nope' }))).toContain(
      'Unknown or inactive reason code',
    );
    const out = await ready.returnToOms(sup, 'ORD-1', {
      reasonCode: 'unfulfillable',
      note: 'test',
    });
    expect(out.status).toBe('returned_to_oms');
    expect(out.releasedReservationIds).toHaveLength(1);
    const [r] = await ds.query(`SELECT status FROM wms.reservations WHERE owner_id = 'ORD-1-L1'`);
    expect(r.status).toBe('released');
    expect(await events('wms.outbound.returned_to_oms')).toEqual([
      expect.objectContaining({ orderId: 'ORD-1', reasonCode: 'unfulfillable' }),
    ]);
    expect(
      await errorOf(ready.returnToOms(sup, 'ORD-1', { reasonCode: 'unfulfillable' })),
    ).toContain('ORDER_NOT_READY');
    // OMS deallocates the unreserved order: it leaves the list.
    const dealloc = await oms.handle(sys, {
      id: 'evt-dealloc-nr',
      type: 'oms.order.deallocated',
      data: { orderId: 'ORD-NR' },
    });
    expect(dealloc).toMatchObject({ result: 'applied', detail: 'cancelled' });
  });

  it('previews a wave without writing, then creates and releases it (scenario 3 and 10)', async () => {
    // Batch: three single-line orders of A; cluster: two multi-line; FEFO with channel shelf life.
    await allocate('ORD-A1', [[ids.A, 2]]);
    await allocate('ORD-A2', [[ids.A, 3]]);
    await allocate('ORD-A3', [[ids.A, 1]]);
    await allocate('ORD-M1', [
      [ids.B, 2],
      [ids.V, 3],
    ]);
    await allocate(
      'ORD-M2',
      [
        [ids.C, 1],
        [ids.V, 2],
      ],
      { minShelfLifeDays: 60 },
    );
    const ledgerBefore = (await ds.query(`SELECT count(*)::int AS n FROM wms.stock_ledger`))[0].n;
    const preview = await waves.preview(sup, {
      locationId: ids.loc,
      criteria: { cutoffWithinHours: 4, pickMode: 'auto', clusterSize: 2 },
    });
    expect(preview.totals).toMatchObject({ orders: 5, picklists: 2 });
    expect(preview.totals.picklistsByKind).toEqual({ batch: 1, cluster: 1 });
    expect(preview.kind).toBe('mixed');
    const vLines = preview.picklists.flatMap((p) => p.lines).filter((l) => l.skuId === ids.V);
    // ORD-M1 gets the earliest batch; ORD-M2 (60-day channel shelf life) skips it.
    expect(vLines.find((l) => l.orderId === 'ORD-M1')?.batchId).toBe(ids.vSoon);
    expect(vLines.find((l) => l.orderId === 'ORD-M2')?.batchId).toBe(ids.vMid);
    expect((await ds.query(`SELECT count(*)::int AS n FROM wms.stock_ledger`))[0].n).toBe(
      ledgerBefore,
    );
    expect((await ds.query(`SELECT count(*)::int AS n FROM wms.waves`))[0].n).toBe(0);

    const wave = await waves.create(sup, {
      locationId: ids.loc,
      criteria: { cutoffWithinHours: 4, pickMode: 'auto', clusterSize: 2 },
    });
    expect(wave).toMatchObject({ status: 'draft', orders: 5 });
    ids.wave = wave.id;
    const released = await waves.release(sup, wave.id);
    expect(released).toMatchObject({ status: 'released', kind: 'mixed', orders: 5 });
    expect(released.picklists.map((p) => p.kind).sort()).toEqual(['batch', 'cluster']);
    for (const p of released.picklists) ids[`pl_${p.kind}`] = p.id;

    // Reservations are pinned to bin + batch and the stock moved available → reserved.
    const pinned = await ds.query(
      `SELECT owner_id, bin_id, batch_id, expires_at FROM wms.reservations WHERE status = 'active' AND owner_id LIKE 'ORD-%' ORDER BY owner_id`,
    );
    expect(pinned.every((r: { bin_id: string | null }) => r.bin_id)).toBe(true);
    expect(await stateQty(ids.A, 'reserved')).toBe(6);
    expect(await stateQty(ids.V, 'reserved', 'PCK-01-01-A-6')).toBe(3);
    expect(await stateQty(ids.V, 'reserved', 'PCK-01-01-A-7')).toBe(2);
    expect(await events('wms.picklist.created')).toHaveLength(2);
    expect(await invariants()).toEqual([]);

    // Pick path: cluster lines go by bin pick sequence, with tote slots per order.
    const cluster = await picking.get(sup, ids.pl_cluster);
    const seqs = cluster.lines.map((l: { binCode: string }) => l.binCode);
    expect(seqs).toEqual([...seqs].sort());
    expect(new Set(cluster.lines.map((l: { toteSlot: number }) => l.toteSlot))).toEqual(
      new Set([1, 2]),
    );
    expect(cluster.next.binCode).toBe(seqs[0]);
  });

  it('confirms picks with scan validation and replays a scan safely', async () => {
    const batch = await picking.get(picker, ids.pl_batch);
    expect(batch.next.lineIds).toHaveLength(3); // all three A orders in one bin visit
    expect(
      await errorOf(
        picking.confirm(picker, ids.pl_batch, { binCode: 'PCK-01-01-A-9', skuId: ids.A, qty: 1 }),
      ),
    ).toContain('WRONG_BIN');
    expect(
      await errorOf(
        picking.confirm(picker, ids.pl_batch, {
          binCode: batch.next.binCode,
          skuId: ids.B,
          qty: 1,
        }),
      ),
    ).toContain('WRONG_SKU');
    await picking.setTotes(picker, ids.pl_batch, { toteCodes: ['T-1'] });
    const first = await picking.confirm(picker, ids.pl_batch, {
      binCode: batch.next.binCode,
      skuId: ids.A,
      qty: 6,
      clientEventId: 'scan-1',
    });
    expect(first).toMatchObject({ replayed: false, completed: true });
    const again = await picking.confirm(picker, ids.pl_batch, {
      binCode: batch.next.binCode,
      skuId: ids.A,
      qty: 6,
      clientEventId: 'scan-1',
    });
    expect(again.replayed).toBe(true);
    expect(await stateQty(ids.A, 'picked')).toBe(6);
    expect(await stateQty(ids.A, 'reserved')).toBe(0);
    const orders = await ds.query(
      `SELECT order_id, status FROM wms.outbound_orders WHERE order_id LIKE 'ORD-A%' ORDER BY order_id`,
    );
    expect(orders.map((o: { status: string }) => o.status)).toEqual(['picked', 'picked', 'picked']);
    const [res] = await ds.query(
      `SELECT status, picked_qty::float AS p FROM wms.reservations WHERE owner_id = 'ORD-A2-L1'`,
    );
    expect(res).toEqual({ status: 'picked', p: 3 });
    expect(await events('wms.picklist.completed')).toHaveLength(1);
  });

  it('short pick: release, hold, count task, wms.picklist.short_pick; list completes', async () => {
    const pl = await picking.get(picker, ids.pl_cluster);
    const vM1 = pl.lines.find(
      (l: { orderId: string; skuId: string }) => l.orderId === 'ORD-M1' && l.skuId === ids.V,
    );
    // The alternative offer: same batch elsewhere? none (V-SOON only in B6).
    const alt = await picking.alternatives(picker, ids.pl_cluster, vM1.id);
    expect(alt.offer).toBeNull();
    expect(
      await errorOf(picking.short(picker, ids.pl_cluster, vM1.id, { reasonCode: 'bogus' })),
    ).toContain('Unknown or inactive reason code');
    await picking.confirm(picker, ids.pl_cluster, {
      lineId: vM1.id,
      binId: vM1.binId,
      skuId: ids.V,
      qty: 1,
    });
    const short = await picking.short(picker, ids.pl_cluster, vM1.id, {
      reasonCode: 'not_found',
      clientEventId: 'short-1',
    });
    expect(short).toMatchObject({ outcome: 'short', qtyShort: 2 });
    expect(
      (
        await picking.short(picker, ids.pl_cluster, vM1.id, {
          reasonCode: 'not_found',
          clientEventId: 'short-1',
        })
      ).replayed,
    ).toBe(true);
    const [task] = await ds.query(`SELECT bin_id, source, status FROM wms.count_tasks`);
    expect(task).toEqual({ bin_id: ids.B6, source: 'short_pick', status: 'open' });
    expect(await events('wms.picklist.short_pick')).toEqual([
      expect.objectContaining({ orderId: 'ORD-M1', qtyShort: 2, reasonCode: 'not_found' }),
    ]);
    // Units released to available in B6 but held until counted; the reservation shrank to what was picked.
    expect(await stateQty(ids.V, 'available', 'PCK-01-01-A-6')).toBe(9);
    const [held] = await ds.query(
      `SELECT held_qty::float AS h FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
      [ids.loc, ids.V],
    );
    expect(held.h).toBe(9);
    const [r] = await ds.query(
      `SELECT status, qty::float AS q, picked_qty::float AS p FROM wms.reservations WHERE owner_id = 'ORD-M1-L2'`,
    );
    expect(r).toEqual({ status: 'picked', q: 1, p: 1 });

    // Finish the rest of the list line by line from the next-bin suggestion.
    for (;;) {
      const nx = (await picking.next(picker, ids.pl_cluster)).next;
      if (!nx) break;
      const detail = await picking.get(picker, ids.pl_cluster);
      const line = detail.lines.find((l: { id: string }) => l.id === nx.lineIds[0]);
      await picking.confirm(picker, ids.pl_cluster, {
        lineId: line.id,
        binId: line.binId,
        skuId: line.skuId,
        batchId: line.batchId ?? undefined,
        qty: line.remaining,
      });
    }
    const done = await picking.get(picker, ids.pl_cluster);
    expect(done.status).toBe('completed');
    const wave = await waves.get(sup, ids.wave);
    expect(wave.status).toBe('picked');
    expect(wave.orders.find((o: { orderId: string }) => o.orderId === 'ORD-M1').hasShort).toBe(
      true,
    );
    expect(await invariants()).toEqual([]);
  });

  it('OMS cancel after release cancels open pick lines and releases their stock', async () => {
    await allocate('ORD-X', [[ids.A, 4]]);
    const w = await waves.create(sup, { locationId: ids.loc, orderIds: ['ORD-X'] });
    const rel = await waves.release(sup, w.id);
    expect(await stateQty(ids.A, 'reserved')).toBe(4);
    const r = await oms.handle(sys, {
      id: 'evt-cancel-x',
      type: 'oms.order.cancelled',
      data: { orderId: 'ORD-X' },
    });
    expect(r).toMatchObject({ result: 'applied', detail: 'cancelled' });
    expect(await stateQty(ids.A, 'reserved')).toBe(0);
    const pl = await picking.get(sup, rel.picklists[0].id);
    expect(pl.status).toBe('cancelled');
    const [o] = await ds.query(`SELECT status FROM wms.outbound_orders WHERE order_id = 'ORD-X'`);
    expect(o.status).toBe('cancelled');
    expect(await invariants()).toEqual([]);
  });

  it('stub generator reserves stock and lands orders on the ready list', async () => {
    const out = await oms.stubOrders(sup, {
      locationId: ids.loc,
      count: 5,
      seed: 7,
      skuIds: [ids.A, ids.C],
    });
    expect(out.created).toBeGreaterThan(0);
    const list = await ready.list(sup, { location_id: ids.loc, q: 'STUB-7' });
    expect((list.data as ReadyRow[]).every((o: ReadyRow) => o.stockCheck === 'ok')).toBe(true);
    expect(await invariants()).toEqual([]);
  });
});
