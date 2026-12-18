/**
 * P8 outbound II against a real PostgreSQL (scenarios 4 and 5 at small scale, services only):
 * pack verification (wrong item, wrong batch, over-pack), expected weight with tolerance and a
 * supervisor override, photo before label, 2-box order with label reprint, bundle needing every
 * component, close → picked → packed + `wms.package.packed`; OMS cancel after packing → unpack
 * back to stock; manifest with a wrong-courier refusal, close with accepted exceptions, courier
 * signature → packed → dispatched; invariants (incl. packed stock = package items). Uses its
 * own throwaway database `wms_it_packing` (needs a role with CREATEDB); skipped without a
 * database password. The same scenarios run against the dev database through HTTP in
 * `test/wms/outbound-p8.devdb-spec.ts` (`npm run test:devdb`).
 */
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { WMS_ROLE_PERMISSIONS, WmsRole } from '@oms/shared-types';
import { AuditService } from '../src/audit/audit.service';
import { SkusService } from '../src/catalogue/skus/skus';
import { Ctx, systemCtx } from '../src/common/request-context';
import { WMS_ENTITIES } from '../src/database/entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../src/database/migrations';
import { FILE_STORE, FileStore } from '../src/files/file-store';
import { FilesService } from '../src/files/files.service';
import { LedgerService } from '../src/inventory/ledger/ledger.service';
import { ReservationsService } from '../src/inventory/reservations/reservations.service';
import { DispatchService } from '../src/outbound/dispatch.service';
import { OmsEventsService } from '../src/outbound/oms-events.service';
import { PackingService } from '../src/outbound/packing.service';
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

const DB = 'wms_it_packing';
const ORG = '00000000-0000-4000-8000-00000000e001';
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

/** In-memory FileStore: photos, labels and signatures never touch the disk here. */
class MemoryStore implements FileStore {
  private readonly files = new Map<string, Buffer>();
  async put(storageKey: string, body: Buffer, contentType: string) {
    this.files.set(storageKey, body);
    return {
      storageKey,
      sizeBytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      contentType,
    };
  }
  async get(storageKey: string) {
    return this.files.get(storageKey)!;
  }
  async delete(storageKey: string) {
    this.files.delete(storageKey);
  }
  async exists(storageKey: string) {
    return this.files.has(storageKey);
  }
}

const errorOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected the call to fail');
};

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

suite('outbound II: packing, unpack, manifests, dispatch (PostgreSQL)', () => {
  let ds: DataSource;
  let packing: PackingService;
  let dispatch: DispatchService;
  let files: FilesService;
  let close: () => Promise<void>;
  const sys = systemCtx(ORG);
  const sup = actor('00000000-0000-4000-8000-0000000000e1', 'supervisor');
  const packer = actor('00000000-0000-4000-8000-0000000000e2', 'floor');
  const ids: Record<string, string> = {};
  let eventNo = 0;

  const events = async (type: string) =>
    (
      await ds.query(
        `SELECT payload FROM wms.outbox_events WHERE event_type = $1 ORDER BY occurred_at, created_at`,
        [type],
      )
    ).map((r: { payload: Record<string, unknown> }) => r.payload);
  const invariants = () =>
    ds.query(`SELECT * FROM wms.check_invariants($1)`, [ORG]) as Promise<unknown[]>;
  const photo = async () =>
    (
      await files.upload(
        packer,
        { buffer: PNG, mimetype: 'image/png', originalname: 'box.png', size: PNG.length },
        { kind: 'photo', locationId: ids.loc },
      )
    ).id;

  let app: { get<T>(t: new (...a: never[]) => T): T };

  /** OMS: reserve, allocate; then wave (one list per order) and pick everything. */
  const allocateAndPick = async (
    orderId: string,
    courier: string,
    lines: { skuId: string; qty: number; parts?: { skuId: string; qty: number }[] }[],
  ) => {
    const reservations = app.get(ReservationsService);
    const payload = [];
    for (const [i, l] of lines.entries()) {
      const orderLineId = `${orderId}-L${i + 1}`;
      for (const part of l.parts ?? [{ skuId: l.skuId, qty: 1 }])
        await reservations.reserve(sys, {
          locationId: ids.loc,
          skuId: part.skuId,
          qty: l.qty * part.qty,
          ownerKind: 'order_line',
          ownerId: orderLineId,
          expiresAt: null,
        });
      payload.push({ orderLineId, skuId: l.skuId, qty: l.qty });
    }
    eventNo += 1;
    await app.get(OmsEventsService).handle(sys, {
      id: `p8-evt-${eventNo}`,
      type: 'oms.order.allocated',
      data: {
        orderId,
        orderNo: orderId,
        locationId: ids.loc,
        courier: { courierAccountId: courier },
        lines: payload,
      },
    });
    const waves = app.get(WavesService);
    const picking = app.get(PickingService);
    const w = await waves.create(sup, {
      locationId: ids.loc,
      orderIds: [orderId],
      criteria: { pickMode: 'single' },
    });
    const released = await waves.release(sup, w.id);
    for (const list of released.picklists) {
      const detail = await picking.get(sup, list.id);
      for (const l of detail.lines as {
        id: string;
        binId: string;
        skuId: string;
        batchId: string | null;
        remaining: number;
      }[])
        await picking.confirm(sup, list.id, {
          lineId: l.id,
          binId: l.binId,
          skuId: l.skuId,
          batchId: l.batchId ?? undefined,
          qty: l.remaining,
        });
    }
  };

  /** One box with everything left on the order, weighed on target, photo, label, close. */
  const packAll = async (orderId: string) => {
    const pkg = await packing.create(packer, { orderId, boxPresetId: ids.box });
    const session = await packing.session(packer, orderId);
    for (const line of session.lines)
      for (const b of line.batches)
        if (b.remaining > 0)
          await packing.addItem(packer, pkg.id, {
            skuId: line.skuId,
            batchId: b.batchId ?? undefined,
            qty: b.remaining,
          });
    const view = await packing.get(packer, pkg.id);
    await packing.weigh(packer, pkg.id, {
      weightG: view.expectedWeightG as number,
      source: 'scale',
    });
    await packing.addPhoto(packer, pkg.id, await photo());
    const label = await packing.label(packer, pkg.id, {});
    await packing.close(packer, pkg.id, { awb: label.awb as string });
    return { id: pkg.id, awb: label.awb as string };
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
        PickingService,
        PackingService,
        DispatchService,
        ReadyService,
        WavesService,
        OmsEventsService,
        FilesService,
        { provide: FILE_STORE, useValue: new MemoryStore() },
        WarehousesService,
        ZonesService,
        BinTypesService,
        BinsService,
        ReferenceDataService,
        SkusService,
      ],
    }).compile();
    const nest = moduleRef.createNestApplication();
    await nest.init();
    app = nest as unknown as typeof app;
    close = () => nest.close();
    ds = nest.get(DataSource);
    packing = nest.get(PackingService);
    dispatch = nest.get(DispatchService);
    files = nest.get(FilesService);

    await ds.query(
      `INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'ITP', 'Packing tenant')`,
      [ORG],
    );
    await nest.get(ReferenceDataService).create(sys, ReasonCode, 'reason_code', {
      kind: 'override',
      code: 'weight_mismatch_ok',
      label: 'Weight mismatch accepted',
    });
    ids.loc = (
      await nest
        .get(WarehousesService)
        .create(sys, { code: 'ITP-WH', name: 'Packing WH', kind: 'warehouse' })
    ).id;
    const zone = await nest.get(ZonesService).create(sys, {
      locationId: ids.loc,
      code: 'PCK',
      name: 'Pick',
      kind: 'pick',
      pickSequenceStart: 1000,
    });
    const shelf = await nest.get(BinTypesService).create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 1000,
    });
    await nest.get(BinsService).bulkCreate(sys, {
      locationId: ids.loc,
      zoneId: zone.id,
      binTypeId: shelf.id,
      aisles: { from: 1, to: 1 },
      racks: { from: 1, to: 1 },
      shelves: { from: 'A', to: 'A' },
      bins: { from: 1, to: 6 },
      mixedSkuAllowed: true,
      mixedBatchAllowed: true,
    });
    const bins: string[] = (
      await ds.query(`SELECT id FROM wms.bins WHERE location_id = $1 ORDER BY code`, [ids.loc])
    ).map((b: { id: string }) => b.id);
    const skus = nest.get(SkusService);
    const sku = async (code: string, weightG?: number, components?: [string, number][]) =>
      (
        await skus.create(sys, {
          code,
          name: code,
          category: 'Test',
          itemClass: 'general',
          standardCostPaise: '1000',
          weightG,
          barcodes: [{ barcode: `${code}-U`, kind: 'unit', qtyPer: 1 }],
          components: components?.map(([componentCode, qty]) => ({ componentCode, qty })),
        })
      ).id;
    ids.A = await sku('ITP-A', 250);
    ids.B = await sku('ITP-B', 400);
    ids.X = await sku('ITP-X', 120);
    ids.Y = await sku('ITP-Y', 80);
    ids.GIFT = await sku('ITP-GIFT', undefined, [
      ['ITP-X', 1],
      ['ITP-Y', 2],
    ]);
    await nest.get(LedgerService).post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: 'ITP-OPEN',
      actorUserId: null,
      lines: [ids.A, ids.B, ids.X, ids.Y].map((skuId, i) => ({
        skuId,
        toBinId: bins[i],
        toState: 'available' as const,
        qty: 100,
      })),
    });
    const [box] = await ds.query(
      `INSERT INTO wms.box_presets (organisation_id, location_id, code, name, length_mm, width_mm, height_mm, tare_g)
       VALUES ($1, $2, 'BOX-S', 'Small', 250, 200, 100, 100) RETURNING id`,
      [ORG, ids.loc],
    );
    ids.box = box.id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it('scenario 4: weight override, photo, label, two boxes, bundle, package.packed', async () => {
    await allocateAndPick('ITP-O1', 'DEL', [{ skuId: ids.A, qty: 2 }]);
    const p1 = await packing.create(packer, { orderId: 'ITP-O1', boxPresetId: ids.box });
    expect(await errorOf(packing.addItem(packer, p1.id, { barcode: 'ITP-B-U' }))).toMatch(
      /^WRONG_SKU/,
    );
    await packing.addItem(packer, p1.id, { barcode: 'ITP-A-U', qty: 2 });
    expect(await errorOf(packing.addItem(packer, p1.id, { barcode: 'ITP-A-U' }))).toMatch(
      /^OVER_PACK/,
    );
    const heavy = await packing.weigh(packer, p1.id, { weightG: 700, source: 'scale' });
    expect(heavy).toMatchObject({
      expectedWeightG: 600,
      expectedWeightMinG: 570,
      expectedWeightMaxG: 630,
      weightStatus: 'out_of_tolerance',
    });
    await packing.addPhoto(packer, p1.id, await photo());
    expect(await errorOf(packing.label(packer, p1.id, {}))).toMatch(/^WEIGHT_OUT_OF_TOLERANCE/);
    await packing.overrideWeight(sup, p1.id, { reasonCode: 'weight_mismatch_ok' });
    const l1 = await packing.label(packer, p1.id, {});
    expect(l1.zpl).toContain('Package 1 of 1');
    expect(await errorOf(packing.close(packer, p1.id, { awb: 'WRONG' }))).toMatch(/^AWB_MISMATCH/);
    const c1 = await packing.close(packer, p1.id, { awb: l1.awb as string });
    expect(c1).toMatchObject({ orderPacked: true, orderStatus: 'packed' });

    // Two boxes: the first label must be reprinted as "1 of 2".
    await allocateAndPick('ITP-O2', 'DEL', [
      { skuId: ids.A, qty: 1 },
      { skuId: ids.B, qty: 1 },
    ]);
    const b1 = await packing.create(packer, { orderId: 'ITP-O2', boxPresetId: ids.box });
    await packing.addItem(packer, b1.id, { skuId: ids.A });
    await packing.weigh(packer, b1.id, { weightG: 350, source: 'manual' });
    expect(await errorOf(packing.label(packer, b1.id, {}))).toMatch(/^PHOTO_REQUIRED/);
    await packing.addPhoto(packer, b1.id, await photo());
    const lb1 = await packing.label(packer, b1.id, {});
    await packing.close(packer, b1.id, { awb: lb1.awb as string });
    const b2 = await packing.create(packer, { orderId: 'ITP-O2', boxPresetId: ids.box });
    expect(b2).toMatchObject({ packageNo: 2, packageCount: 2 });
    await packing.addItem(packer, b2.id, { skuId: ids.B });
    await packing.weigh(packer, b2.id, { weightG: 500, source: 'scale' });
    await packing.addPhoto(packer, b2.id, await photo());
    const lb2 = await packing.label(packer, b2.id, {});
    expect(lb2.reprint).toEqual([b1.id]);
    expect((await packing.label(packer, b1.id, {})).zpl).toContain('Package 1 of 2');
    expect(await packing.close(packer, b2.id, { awb: lb2.awb as string })).toMatchObject({
      orderPacked: true,
    });

    // Bundle: X + 2 × Y in the same box.
    await allocateAndPick('ITP-O3', 'BD', [
      {
        skuId: ids.GIFT,
        qty: 1,
        parts: [
          { skuId: ids.X, qty: 1 },
          { skuId: ids.Y, qty: 2 },
        ],
      },
    ]);
    const g = await packing.create(packer, { orderId: 'ITP-O3', boxPresetId: ids.box });
    await packing.addItem(packer, g.id, { skuId: ids.X });
    await packing.addItem(packer, g.id, { skuId: ids.Y });
    await packing.weigh(packer, g.id, { weightG: 300, source: 'scale' });
    await packing.addPhoto(packer, g.id, await photo());
    expect(await errorOf(packing.label(packer, g.id, {}))).toMatch(/^BUNDLE_INCOMPLETE/);
    await packing.addItem(packer, g.id, { skuId: ids.Y });
    await packing.weigh(packer, g.id, { weightG: 380, source: 'scale' });
    const lg = await packing.label(packer, g.id, {});
    await packing.close(packer, g.id, { awb: lg.awb as string });

    const packed = await events('wms.package.packed');
    expect(packed).toHaveLength(4);
    expect(packed[0]).toMatchObject({
      orderId: 'ITP-O1',
      weightG: 700,
      weightSource: 'scale',
      weightStatus: 'overridden',
      dims: { lengthMm: 250, widthMm: 200, heightMm: 100 },
    });
    expect((packed[0].photoFileIds as string[]).length).toBe(1);
    expect(await invariants()).toEqual([]);
  });

  it('unpack after an OMS cancel returns the units to stock', async () => {
    await allocateAndPick('ITP-O4', 'DEL', [{ skuId: ids.B, qty: 1 }]);
    const p = await packAll('ITP-O4');
    await app.get(OmsEventsService).handle(sys, {
      id: 'p8-cancel-1',
      type: 'oms.order.cancelled',
      data: { orderId: 'ITP-O4' },
    });
    const queue = await packing.unpackQueue(sup, ids.loc);
    expect(queue.packages.map((x) => x.id)).toEqual([p.id]);
    const out = await packing.unpack(sup, p.id, { reason: 'cancelled' });
    expect(out).toMatchObject({ outcome: 'restock' });
    expect(await events('wms.package.unpacked')).toHaveLength(1);
    expect(await invariants()).toEqual([]);
  });

  it('scenario 5: wrong courier refused, exceptions accepted, signature dispatches', async () => {
    const del: { id: string; awb: string }[] = [];
    for (const n of [5, 6, 7]) {
      await allocateAndPick(`ITP-O${n}`, 'DEL', [{ skuId: ids.A, qty: 1 }]);
      del.push(await packAll(`ITP-O${n}`));
    }
    const mf = await dispatch.open(packer, { locationId: ids.loc, courierAccountId: 'DEL' });
    const [bdPkg] = (await packing.list(sup, { location_id: ids.loc, courier_account_id: 'BD' }))
      .data as { awb: string }[];
    expect(await errorOf(dispatch.scan(packer, { manifestId: mf.id, code: bdPkg.awb }))).toMatch(
      /^WRONG_COURIER/,
    );
    // Earlier DEL boxes (orders 1 and 2) plus these three: scan all but two.
    const pending = (await dispatch.get(sup, mf.id)).pending as { awb: string }[];
    for (const p of pending.slice(0, -2))
      await dispatch.scan(packer, { manifestId: mf.id, code: p.awb });
    expect(await errorOf(dispatch.close(sup, mf.id, {}))).toMatch(/^MANIFEST_EXCEPTIONS: 2/);
    const closed = await dispatch.close(sup, mf.id, { acceptExceptions: true, reason: 're-tape' });
    expect(closed).toMatchObject({ status: 'closed', exceptionCount: 2 });
    const done = await dispatch.signature(packer, mf.id, { courierRepName: 'Ravi' });
    expect(done).toMatchObject({ dispatchedPackages: pending.length - 2 });
    expect(await events('wms.dispatch.completed')).toHaveLength(1);
    expect(await errorOf(packing.unpack(sup, del[0].id, { reason: 'late' }))).toMatch(
      /^(ALREADY_MANIFESTED|INVALID_STATUS)/,
    );
    expect(await invariants()).toEqual([]);
  });
});
