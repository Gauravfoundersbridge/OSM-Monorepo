/**
 * P8-QA-01 (task.md §16 scenarios 4 and 5) against the configured development database,
 * through the real app (AppModule + HTTP, web and floor), in a throwaway tenant per run:
 *
 * - scenario 4 (packing): a scale reading outside tolerance blocks the label until a
 *   supervisor overrides it on the handheld; photo; label; a 2-box order; a bundle needs every
 *   component; `wms.package.packed` carries weight, source, dims and photos; plus unpack after
 *   an OMS cancel (P8-BE-02);
 * - scenario 5 (dispatch): 298 packages on 2 courier manifests; a wrong-courier scan is
 *   refused; one manifest closes with 2 exceptions accepted by a supervisor; courier
 *   signature; the ledger moves packed → dispatched; the 24-hour exception job.
 *
 * Run with `npm run test:devdb` (not part of `npm test` / `test:e2e`). Writes a new tenant into
 * the `wms` schema of POSTGRES_DATABASE; reseed with `npm run db:setup` afterwards.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { SkusService } from '../../src/catalogue/skus/skus';
import { systemCtx } from '../../src/common/request-context';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../../src/database/migrations';
import { HttpExceptionFilter } from '../../src/exceptions/http-exception.filter';
import { HardwareService } from '../../src/floor/hardware/hardware.service';
import { LedgerService } from '../../src/inventory/ledger/ledger.service';
import { ReservationsService } from '../../src/inventory/reservations/reservations.service';
import { StockCommandsService } from '../../src/inventory/stock-commands.service';
import { BinTypesService } from '../../src/setup/bin-types/bin-types';
import { BinsService } from '../../src/setup/bins/bins.service';
import { ReasonCode } from '../../src/setup/entities/reason-code.entity';
import { ReferenceDataService } from '../../src/setup/reasons/reference-data';
import { WarehousesService } from '../../src/setup/warehouses/warehouses.service';
import { ZonesService } from '../../src/setup/zones/zones';

function loadEnv(): void {
  const file = join(__dirname, '..', '..', '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadEnv();

const RUN = Date.now().toString(36).toUpperCase().slice(-6);
const ORG = randomUUID();
const U = { admin: randomUUID(), packer: randomUUID(), sup: randomUUID() };
const CODES = {
  admin: `adm8-${RUN}`.toLowerCase(),
  packer: `pck8-${RUN}`.toLowerCase(),
  sup: `sup8-${RUN}`.toLowerCase(),
};
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

interface SessionLine {
  orderLineId: string;
  skuId: string;
  remaining: number;
  batches: { batchId: string | null; batchNo: string | null; remaining: number }[];
}

describe('P8-QA-01: scenarios 4 and 5 (dev database, HTTP)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: keyof typeof CODES, r: request.Test) =>
    r.set('x-organisation-id', ORG).set('x-wms-user', CODES[who]);
  const asAdmin = (r: request.Test) => as('admin', r);
  const restoreError = console.error;
  let floorDevice = '';
  let floorSession = '';
  const floor = (r: request.Test) =>
    r.set('x-floor-device', floorDevice).set('x-floor-session', floorSession);
  let n = 0;
  const cid = (tag: string) => `${tag}-${RUN}-${String(n++).padStart(5, '0')}`;

  const events = async (type: string) =>
    (
      await ds.query(
        `SELECT payload FROM wms.outbox_events WHERE organisation_id = $1 AND event_type = $2
          ORDER BY occurred_at, created_at`,
        [ORG, type],
      )
    ).map((r: { payload: Record<string, unknown> }) => r.payload);
  const invariants = () =>
    ds.query(`SELECT * FROM wms.check_invariants($1)`, [ORG]) as Promise<unknown[]>;
  const errorOf = (res: request.Response) =>
    String(
      (res.body as { exceptionMessage?: string }).exceptionMessage ?? JSON.stringify(res.body),
    );

  /** OMS allocates an order: reserve each line (OMS's job), then `oms.order.allocated`. */
  const allocate = async (
    orderId: string,
    courier: string,
    lines: { skuId: string; qty: number; components?: { skuId: string; qty: number }[] }[],
  ) => {
    const reservations = app.get(ReservationsService);
    const sys = systemCtx(ORG);
    const payloadLines = [];
    for (const [i, l] of lines.entries()) {
      const orderLineId = `${orderId}-L${i + 1}`;
      for (const part of l.components ?? [{ skuId: l.skuId, qty: 1 }])
        await reservations.reserve(sys, {
          locationId: ids.loc,
          skuId: part.skuId,
          qty: l.qty * part.qty,
          ownerKind: 'order_line',
          ownerId: orderLineId,
          expiresAt: null,
        });
      payloadLines.push({ orderLineId, skuId: l.skuId, qty: l.qty });
    }
    await asAdmin(http().post('/wms/integrations/oms/events'))
      .send({
        type: 'oms.order.allocated',
        data: {
          orderId,
          orderNo: orderId,
          locationId: ids.loc,
          channelId: 'web',
          courier: { courierAccountId: courier, mode: 'surface' },
          cutoffAt: new Date(Date.now() + 3_600_000).toISOString(),
          lines: payloadLines,
        },
      })
      .expect(201);
  };

  /** Waves the orders (one list each) and picks every line on the web. */
  const waveAndPick = async (orderIds: string[]) => {
    const w = (
      await asAdmin(http().post('/wms/waves'))
        .send({ locationId: ids.loc, orderIds, criteria: { pickMode: 'single' } })
        .expect(201)
    ).body as { id: string; orders: number };
    expect(w.orders).toBe(orderIds.length);
    const released = (await asAdmin(http().post(`/wms/waves/${w.id}/release`)).expect(201))
      .body as { picklists: { id: string }[]; excluded: unknown[] };
    expect(released.excluded).toEqual([]);
    for (const list of released.picklists) {
      const detail = (await asAdmin(http().get(`/wms/picklists/${list.id}`)).expect(200)).body as {
        lines: {
          id: string;
          binId: string;
          skuId: string;
          batchId: string | null;
          remaining: number;
        }[];
      };
      for (const line of detail.lines)
        await asAdmin(http().post(`/wms/picklists/${list.id}/confirm`))
          .send({
            lineId: line.id,
            binId: line.binId,
            skuId: line.skuId,
            ...(line.batchId ? { batchId: line.batchId } : {}),
            qty: line.remaining,
          })
          .expect(201);
    }
  };

  const uploadPhoto = async (packageId: string) =>
    (
      await asAdmin(http().post('/wms/files'))
        .field('kind', 'photo')
        .field('locationId', ids.loc)
        .field('ownerKind', 'package')
        .field('ownerId', packageId)
        .attach('file', PIXEL, { filename: 'sealed.png', contentType: 'image/png' })
        .expect(201)
    ).body.id as string;

  /** Packs every remaining unit of an order into one box on the web (helper for scenario 5). */
  const packWhole = async (orderId: string) => {
    const pkg = (
      await asAdmin(http().post('/wms/packages'))
        .send({ orderId, boxPresetId: ids.boxS })
        .expect(201)
    ).body as { id: string };
    const session = (await asAdmin(http().get(`/wms/pack-queue/${orderId}`)).expect(200)).body as {
      lines: SessionLine[];
    };
    for (const line of session.lines)
      for (const b of line.batches)
        if (b.remaining > 0)
          await asAdmin(http().post(`/wms/packages/${pkg.id}/items`))
            .send({
              skuId: line.skuId,
              ...(b.batchId ? { batchId: b.batchId } : {}),
              qty: b.remaining,
            })
            .expect(201);
    const weighed = (await asAdmin(http().get(`/wms/packages/${pkg.id}`)).expect(200)).body as {
      expectedWeightG: number;
    };
    await asAdmin(http().post(`/wms/packages/${pkg.id}/weight`))
      .send({ weightG: weighed.expectedWeightG, source: 'scale', scaleId: ids.scale })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${pkg.id}/photo`))
      .send({ fileId: ids.sharedPhoto })
      .expect(201);
    const label = (
      await asAdmin(http().post(`/wms/packages/${pkg.id}/label`))
        .send({})
        .expect(201)
    ).body as { awb: string };
    await asAdmin(http().post(`/wms/packages/${pkg.id}/close`))
      .send({ awb: label.awb })
      .expect(201);
    return { id: pkg.id, awb: label.awb };
  };

  beforeAll(async () => {
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (String(args[0]).startsWith('Audit delivery failed')) return;
      restoreError(...args);
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: ['error', 'warn'] });
    app.useGlobalFilters(new HttpExceptionFilter('warehouse-management-service'));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    ds = app.get(DataSource);
    const applied = new Set(
      (await ds.query(`SELECT name FROM public.${WMS_MIGRATIONS_TABLE}`)).map(
        (r: { name: string }) => r.name,
      ),
    );
    const pending = WMS_MIGRATIONS.map((m) => m.name).filter((x) => !applied.has(x));
    if (pending.length)
      throw new Error(`Pending WMS migrations (${pending.join(', ')}): run npm run migration:run`);
    const sys = systemCtx(ORG);

    await ds.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, $2, 'P8 QA tenant')`, [
      ORG,
      `P8QA-${RUN}`,
    ]);
    const refs = app.get(ReferenceDataService);
    await refs.create(sys, ReasonCode, 'reason_code', {
      kind: 'override',
      code: 'weight_mismatch_ok',
      label: 'Weight mismatch accepted',
    });

    ids.loc = (
      await app
        .get(WarehousesService)
        .create(sys, { code: `Q8-${RUN}`, name: 'P8 QA warehouse', kind: 'warehouse' })
    ).id;
    const zone = await app.get(ZonesService).create(sys, {
      locationId: ids.loc,
      code: 'PKA',
      name: 'Pick A',
      kind: 'pick',
      pickSequenceStart: 1000,
    });
    const shelf = await app.get(BinTypesService).create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 5000,
    });
    await app.get(BinsService).bulkCreate(sys, {
      locationId: ids.loc,
      zoneId: zone.id,
      binTypeId: shelf.id,
      aisles: { from: 1, to: 2 },
      racks: { from: 1, to: 3 },
      shelves: { from: 'A', to: 'B' },
      bins: { from: 1, to: 4 },
      mixedSkuAllowed: true,
      mixedBatchAllowed: true,
    });
    const bins: string[] = (
      await ds.query(`SELECT id FROM wms.bins WHERE location_id = $1 ORDER BY code`, [ids.loc])
    ).map((b: { id: string }) => b.id);

    const skus = app.get(SkusService);
    const mk = async (
      tag: string,
      weightG: number,
      opts: {
        batch?: boolean;
        barcodes?: { barcode: string; kind: 'unit' | 'case'; qtyPer: number }[];
        components?: { componentCode: string; qty: number }[];
      } = {},
    ) =>
      (
        await skus.create(sys, {
          code: `Q8-${RUN}-${tag}`,
          name: `QA ${tag}`,
          category: 'QA',
          itemClass: opts.batch ? 'supplement' : 'general',
          standardCostPaise: '1000',
          weightG: opts.components ? undefined : weightG,
          isBatchTracked: !!opts.batch,
          isExpiryTracked: !!opts.batch,
          barcodes: opts.barcodes,
          components: opts.components,
        })
      ).id;
    ids.skuA = await mk('A', 250, {
      barcodes: [
        { barcode: `QA${RUN}A1`, kind: 'unit', qtyPer: 1 },
        { barcode: `QA${RUN}A2`, kind: 'case', qtyPer: 2 },
      ],
    });
    ids.skuB = await mk('B', 400, {
      barcodes: [{ barcode: `QA${RUN}B1`, kind: 'unit', qtyPer: 1 }],
    });
    ids.skuC = await mk('C', 150, { batch: true });
    ids.skuX = await mk('X', 120);
    ids.skuY = await mk('Y', 80);
    ids.gift = await mk('GIFT', 0, {
      components: [
        { componentCode: `Q8-${RUN}-X`, qty: 1 },
        { componentCode: `Q8-${RUN}-Y`, qty: 2 },
      ],
    });
    ids.batchC = (
      await app.get(StockCommandsService).createBatch(sys, {
        skuId: ids.skuC,
        batchNo: `C-${RUN}`,
        expiresOn: day(300),
        unitCostPaise: '500',
      })
    ).id;
    ids.batchC2 = (
      await app.get(StockCommandsService).createBatch(sys, {
        skuId: ids.skuC,
        batchNo: `C2-${RUN}`,
        expiresOn: day(500),
        unitCostPaise: '500',
      })
    ).id;
    // Scenario 5: 6 plain SKUs with plenty of stock.
    const bulk: string[] = [];
    for (let i = 1; i <= 6; i++) bulk.push(await mk(`S${i}`, 100 + i * 30));
    ids.bulk = JSON.stringify(bulk);
    await app.get(LedgerService).post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: `P8QA-${RUN}`,
      actorUserId: null,
      lines: [
        { skuId: ids.skuA, binId: bins[0], qty: 50 },
        { skuId: ids.skuB, binId: bins[1], qty: 50 },
        { skuId: ids.skuC, batchId: ids.batchC, binId: bins[2], qty: 50 },
        { skuId: ids.skuC, batchId: ids.batchC2, binId: bins[3], qty: 50 },
        { skuId: ids.skuX, binId: bins[4], qty: 50 },
        { skuId: ids.skuY, binId: bins[5], qty: 50 },
        ...bulk.map((skuId, i) => ({ skuId, binId: bins[6 + i], qty: 400 })),
      ].map((l) => ({
        skuId: l.skuId,
        batchId: (l as { batchId?: string }).batchId,
        toBinId: l.binId,
        toState: 'available' as const,
        qty: l.qty,
      })),
    });

    const scope = (userId: string, code: string, role: string, locationId: string | null) =>
      ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [ORG, userId, code, role, locationId],
      );
    await scope(U.admin, CODES.admin, 'warehouse_manager', null);
    await scope(U.packer, CODES.packer, 'floor', ids.loc);
    await scope(U.sup, CODES.sup, 'supervisor', ids.loc);

    const hw = app.get(HardwareService);
    ids.boxS = (
      await hw.createBoxPreset(sys, {
        locationId: ids.loc,
        code: 'BOX-S',
        name: 'Small',
        lengthMm: 250,
        widthMm: 200,
        heightMm: 100,
        tareG: 100,
      })
    ).id;
    ids.scale = (
      await hw.createScale(sys, {
        locationId: ids.loc,
        code: 'SCL-1',
        name: 'Bench scale',
        connection: 'web_serial',
        protocol: 'generic_ascii',
      })
    ).id;
    ids.station = (
      await hw.createStation(sys, {
        locationId: ids.loc,
        code: 'PAK-1',
        kind: 'packing',
        scaleId: ids.scale,
        boxSet: [ids.boxS],
      })
    ).id;
    await asAdmin(http().post('/wms/totes'))
      .send({
        locationId: ids.loc,
        codes: Array.from({ length: 10 }, (_, i) => `T8${RUN}-${i + 1}`),
      })
      .expect(201);

    // A packing handheld with the packer signed in; the supervisor has a PIN for overrides.
    await ds.query(
      `DELETE FROM wms.floor_rate_limits WHERE bucket ~ '^(register|pin):ip:(::ffff:)?127\\.0\\.0\\.1$'`,
    );
    const created = await asAdmin(http().post('/wms/devices'))
      .send({ locationId: ids.loc, label: `PACK-${RUN}` })
      .expect(201);
    floorDevice = (
      await http()
        .post('/floor/devices/register')
        .send({ code: created.body.registrationCode, os: 'Android 13', model: 'TC52' })
        .expect(200)
    ).body.deviceToken;
    await asAdmin(http().post(`/wms/floor-users/${U.packer}/pin`))
      .send({ pin: '3817' })
      .expect(201);
    await asAdmin(http().post(`/wms/floor-users/${U.sup}/pin`))
      .send({ pin: '5926' })
      .expect(201);
    floorSession = (
      await http()
        .post('/floor/login')
        .set('x-floor-device', floorDevice)
        .send({ employeeCode: CODES.packer, pin: '3817' })
        .expect(200)
    ).body.sessionToken;
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    (console.error as jest.Mock).mockRestore?.();
    console.log(`P8-QA-01 tenant ${ORG} · run ${RUN} (reseed with npm run db:setup)`);
  });

  it('scenario 4: scale weight out of tolerance needs a supervisor, photo, label, 2 boxes, bundle, package.packed', async () => {
    const A = `P8A-${RUN}`;
    const B = `P8B-${RUN}`;
    const D = `P8D-${RUN}`;
    await allocate(A, 'DELHIVERY', [{ skuId: ids.skuA, qty: 2 }]);
    await allocate(B, 'DELHIVERY', [
      { skuId: ids.skuB, qty: 1 },
      { skuId: ids.skuC, qty: 1 },
    ]);
    await allocate(D, 'BLUEDART', [
      {
        skuId: ids.gift,
        qty: 1,
        components: [
          { skuId: ids.skuX, qty: 1 },
          { skuId: ids.skuY, qty: 2 },
        ],
      },
    ]);
    await waveAndPick([A, B, D]);

    // --- Order A on the handheld: case barcode (2 units), box, scale weight way off.
    const tasks = (await floor(http().get('/floor/tasks')).query({ kind: 'pack' }).expect(200))
      .body as { id: string; ref: string; qty: number }[];
    const taskA = tasks.find((t) => t.ref === A)!;
    expect(taskA.qty).toBe(2);
    await floor(http().post('/floor/claim'))
      .send({ taskKind: 'pack', taskId: taskA.id })
      .expect(200);
    const session = (await floor(http().get(`/floor/pack/${taskA.id}`)).expect(200)).body as {
      lines: SessionLine[];
      settings: { weightTolerancePct: number; photoRequired: boolean };
    };
    expect(session.lines).toHaveLength(1);
    expect(session.settings).toMatchObject({ weightTolerancePct: 5, photoRequired: true });
    const photoId = (
      await floor(http().post('/floor/files'))
        .field('kind', 'photo')
        .field('ownerKind', 'package')
        .attach('file', PIXEL, { filename: 'box.png', contentType: 'image/png' })
        .expect(200)
    ).body.id as string;
    const start = {
      clientEventId: cid('pkstart'),
      kind: 'pack.start',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      taskKind: 'pack',
      taskId: taskA.id,
      payload: {},
    };
    const ref = { packageClientEventId: start.clientEventId };
    const ev = (kind: string, payload: Record<string, unknown>, ago: number) => ({
      clientEventId: cid(kind.replace('.', '')),
      kind,
      occurredAt: new Date(Date.now() - ago).toISOString(),
      taskKind: 'pack',
      taskId: taskA.id,
      payload: { ...ref, ...payload },
    });
    const synced = (
      await floor(http().post('/floor/sync'))
        .send({
          events: [
            start,
            ev('pack.item', { barcode: `QA${RUN}A2` }, 50_000),
            ev('pack.box', { boxPresetId: ids.boxS }, 40_000),
            ev('pack.weight', { weightG: 900, source: 'scale', scaleId: ids.scale }, 30_000),
            ev('pack.photo', { fileId: photoId }, 20_000),
          ],
        })
        .expect(200)
    ).body.results as {
      result: string;
      warning?: string;
      error?: string;
      response?: { id?: string };
    }[];
    expect(synced.map((r) => r.result)).toEqual(Array(5).fill('applied'));
    expect(synced[3].warning).toMatch(/WEIGHT_OUT_OF_TOLERANCE/);
    const pkgA = synced[0].response!.id!;
    const viewA = (await asAdmin(http().get(`/wms/packages/${pkgA}`)).expect(200)).body;
    // 2 × 250 g + 100 g tare = 600 g, tolerance max(5 %, 20 g) = 30 g.
    expect(viewA).toMatchObject({
      units: 2,
      expectedWeightG: 600,
      expectedWeightMinG: 570,
      expectedWeightMaxG: 630,
      weightG: 900,
      weightSource: 'scale',
      weightStatus: 'out_of_tolerance',
      photoFileIds: [photoId],
    });
    // Printing is blocked until a supervisor overrides.
    const blocked = await floor(http().post(`/floor/packages/${pkgA}/label`))
      .send({})
      .expect(422);
    expect(errorOf(blocked)).toMatch(/^WEIGHT_OUT_OF_TOLERANCE/);
    await floor(http().post(`/floor/packages/${pkgA}/override-weight`))
      .send({ reasonCode: 'weight_mismatch_ok' })
      .expect(401);
    const override = await floor(http().post('/floor/supervisor-pin'))
      .send({ employeeCode: CODES.sup, pin: '5926', permission: 'wms.packing.override_weight' })
      .expect(200);
    const overridden = (
      await floor(http().post(`/floor/packages/${pkgA}/override-weight`))
        .set('x-floor-supervisor', override.body.supervisorToken)
        .send({ reasonCode: 'weight_mismatch_ok', note: 'Extra padding' })
        .expect(200)
    ).body;
    expect(overridden).toMatchObject({ weightStatus: 'overridden', weightOverrideBy: U.sup });
    const labelA = (
      await floor(http().post(`/floor/packages/${pkgA}/label`))
        .send({})
        .expect(200)
    ).body as { awb: string; zpl: string; pdfBase64: string; labelFileId: string };
    expect(labelA.zpl).toContain('Package 1 of 1');
    expect(Buffer.from(labelA.pdfBase64, 'base64').subarray(0, 4).toString()).toBe('%PDF');
    const wrongAwb = (
      await floor(http().post('/floor/sync'))
        .send({ events: [ev('pack.close', { packageId: pkgA, awb: 'NOT-THIS-ONE' }, 0)] })
        .expect(200)
    ).body.results[0];
    expect(wrongAwb).toMatchObject({ result: 'rejected' });
    expect(wrongAwb.error).toMatch(/^AWB_MISMATCH/);
    const closeA = (
      await floor(http().post('/floor/sync'))
        .send({ events: [ev('pack.close', { packageId: pkgA, awb: labelA.awb }, 0)] })
        .expect(200)
    ).body.results[0];
    expect(closeA).toMatchObject({ result: 'applied' });

    // --- Order B on the web: two boxes; wrong item and wrong batch block.
    const b1 = (
      await asAdmin(http().post('/wms/packages'))
        .send({ orderId: B, boxPresetId: ids.boxS })
        .expect(201)
    ).body as { id: string };
    const wrongSku = await asAdmin(http().post(`/wms/packages/${b1.id}/items`))
      .send({ barcode: `QA${RUN}A1` })
      .expect(422);
    expect(errorOf(wrongSku)).toMatch(/^WRONG_SKU/);
    await asAdmin(http().post(`/wms/packages/${b1.id}/items`))
      .send({ barcode: `QA${RUN}B1` })
      .expect(201);
    const over = await asAdmin(http().post(`/wms/packages/${b1.id}/items`))
      .send({ barcode: `QA${RUN}B1` })
      .expect(422);
    expect(errorOf(over)).toMatch(/^OVER_PACK/);
    await asAdmin(http().post(`/wms/packages/${b1.id}/weight`))
      .send({ weightG: 505, source: 'manual' })
      .expect(201);
    const noPhoto = await asAdmin(http().post(`/wms/packages/${b1.id}/label`))
      .send({})
      .expect(422);
    expect(errorOf(noPhoto)).toMatch(/^PHOTO_REQUIRED/);
    ids.sharedPhoto = await uploadPhoto(b1.id);
    await asAdmin(http().post(`/wms/packages/${b1.id}/photo`))
      .send({ fileId: ids.sharedPhoto })
      .expect(201);
    const early = await asAdmin(http().post(`/wms/packages/${b1.id}/close`))
      .send({})
      .expect(422);
    expect(errorOf(early)).toMatch(/^LABEL_REQUIRED/);
    const label1 = (
      await asAdmin(http().post(`/wms/packages/${b1.id}/label`))
        .send({})
        .expect(201)
    ).body as { awb: string };
    await asAdmin(http().post(`/wms/packages/${b1.id}/close`))
      .send({ awb: label1.awb })
      .expect(201);
    const b2 = (
      await asAdmin(http().post('/wms/packages'))
        .send({ orderId: B, boxPresetId: ids.boxS })
        .expect(201)
    ).body as { id: string; packageNo: number; packageCount: number };
    expect(b2).toMatchObject({ packageNo: 2, packageCount: 2 });
    const wrongBatch = await asAdmin(http().post(`/wms/packages/${b2.id}/items`))
      .send({ skuId: ids.skuC, batchId: ids.batchC2 })
      .expect(422);
    expect(errorOf(wrongBatch)).toMatch(/^WRONG_BATCH/);
    await asAdmin(http().post(`/wms/packages/${b2.id}/items`))
      .send({ skuId: ids.skuC, batchNo: `C-${RUN}` })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${b2.id}/weight`))
      .send({ weightG: 255, source: 'scale', scaleId: ids.scale })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${b2.id}/photo`))
      .send({ fileId: ids.sharedPhoto })
      .expect(201);
    const label2 = (
      await asAdmin(http().post(`/wms/packages/${b2.id}/label`))
        .send({})
        .expect(201)
    ).body as { awb: string; zpl: string; reprint: string[] };
    expect(label2.zpl).toContain('Package 2 of 2');
    // Box 1 printed "1 of 1": it must be reprinted as "1 of 2".
    expect(label2.reprint).toEqual([b1.id]);
    const reprint = (
      await asAdmin(http().post(`/wms/packages/${b1.id}/label`))
        .send({})
        .expect(201)
    ).body as { awb: string; zpl: string };
    expect(reprint.awb).toBe(label1.awb);
    expect(reprint.zpl).toContain('Package 1 of 2');
    const closeB = (
      await asAdmin(http().post(`/wms/packages/${b2.id}/close`))
        .send({ awb: label2.awb })
        .expect(201)
    ).body;
    expect(closeB).toMatchObject({ orderPacked: true, orderStatus: 'packed' });

    // --- Order D: a gift box (X + 2 × Y) — every component before the label.
    const session4 = (await asAdmin(http().get(`/wms/pack-queue/${D}`)).expect(200)).body as {
      lines: (SessionLine & { bundle: { skuId: string } | null })[];
      bundles: { skuId: string; components: unknown[] }[];
    };
    expect(session4.lines.every((l) => l.bundle?.skuId === ids.gift)).toBe(true);
    expect(session4.bundles).toEqual([
      expect.objectContaining({ skuId: ids.gift, components: expect.any(Array) }),
    ]);
    const d1 = (
      await asAdmin(http().post('/wms/packages'))
        .send({ orderId: D, boxPresetId: ids.boxS })
        .expect(201)
    ).body as { id: string };
    await asAdmin(http().post(`/wms/packages/${d1.id}/items`))
      .send({ skuId: ids.skuX })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${d1.id}/items`))
      .send({ skuId: ids.skuY })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${d1.id}/weight`))
      .send({ weightG: 300, source: 'scale', scaleId: ids.scale })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${d1.id}/photo`))
      .send({ fileId: ids.sharedPhoto })
      .expect(201);
    const partial = await asAdmin(http().post(`/wms/packages/${d1.id}/label`))
      .send({})
      .expect(422);
    expect(errorOf(partial)).toMatch(/^BUNDLE_INCOMPLETE/);
    await asAdmin(http().post(`/wms/packages/${d1.id}/items`))
      .send({ skuId: ids.skuY })
      .expect(201);
    await asAdmin(http().post(`/wms/packages/${d1.id}/weight`))
      .send({ weightG: 382, source: 'scale', scaleId: ids.scale })
      .expect(201);
    const labelD = (
      await asAdmin(http().post(`/wms/packages/${d1.id}/label`))
        .send({})
        .expect(201)
    ).body as { awb: string };
    await asAdmin(http().post(`/wms/packages/${d1.id}/close`))
      .send({ awb: labelD.awb })
      .expect(201);

    // --- OMS is told: wms.package.packed with weight, source, dims, photos and items.
    const packed = await events('wms.package.packed');
    expect(packed).toHaveLength(4);
    expect(packed.find((p: Record<string, unknown>) => p.packageId === pkgA)).toMatchObject({
      orderId: A,
      weightG: 900,
      weightSource: 'scale',
      weightStatus: 'overridden',
      weightOverride: { by: U.sup, reasonCode: 'weight_mismatch_ok' },
      dims: { lengthMm: 250, widthMm: 200, heightMm: 100 },
      photoFileIds: [photoId],
      awb: labelA.awb,
      items: [expect.objectContaining({ skuId: ids.skuA, qty: 2 })],
      orderPacked: true,
    });
    expect(packed.find((p: Record<string, unknown>) => p.packageId === b2.id)).toMatchObject({
      packageNo: 2,
      packageCount: 2,
      items: [expect.objectContaining({ skuId: ids.skuC, batchId: ids.batchC })],
    });
    expect(packed.find((p: Record<string, unknown>) => p.packageId === d1.id)).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ bundleSkuId: ids.gift })]),
    });
    const [orders] = await ds.query(
      `SELECT count(*) FILTER (WHERE status = 'packed')::int AS packed FROM wms.outbound_orders
        WHERE organisation_id = $1 AND order_id = ANY($2)`,
      [ORG, [A, B, D]],
    );
    expect(orders.packed).toBe(3);
    const [totes] = await ds.query(
      `SELECT count(*) FILTER (WHERE status = 'in_use')::int AS used FROM wms.totes WHERE location_id = $1`,
      [ids.loc],
    );
    expect(totes.used).toBe(0);
    const audit = await ds.query(
      `SELECT supervisor_user_id FROM wms.audit_entries WHERE organisation_id = $1 AND action = 'package.weight_override'`,
      [ORG],
    );
    expect(audit).toEqual([{ supervisor_user_id: U.sup }]);

    // --- P8-BE-02: OMS cancels a packed order → unpack task; unpacked back to stock.
    const E = `P8E-${RUN}`;
    await allocate(E, 'DELHIVERY', [{ skuId: ids.skuB, qty: 1 }]);
    await waveAndPick([E]);
    const pkgE = await packWhole(E);
    const available = async () =>
      (
        await ds.query(
          `SELECT coalesce(sum(qty), 0)::float AS q FROM wms.inventory_items WHERE sku_id = $1 AND state = 'available'`,
          [ids.skuB],
        )
      )[0].q as number;
    const before = await available();
    await asAdmin(http().post('/wms/integrations/oms/events'))
      .send({ type: 'oms.order.cancelled', data: { orderId: E, reason: 'customer' } })
      .expect(201);
    const queue = (
      await asAdmin(http().get('/wms/unpack-queue')).query({ location_id: ids.loc }).expect(200)
    ).body as { packages: { id: string }[] };
    expect(queue.packages.map((p) => p.id)).toEqual([pkgE.id]);
    const refused = await asAdmin(http().post('/wms/dispatch/scan'))
      .send({ locationId: ids.loc, code: pkgE.awb })
      .expect(409);
    expect(errorOf(refused)).toMatch(/cancelled/);
    const unpacked = (
      await asAdmin(http().post(`/wms/packages/${pkgE.id}/unpack`))
        .send({ reason: 'OMS cancelled after packing' })
        .expect(201)
    ).body;
    expect(unpacked).toMatchObject({ outcome: 'restock', package: { status: 'unpacked' } });
    expect(await available()).toBe(before + 1);
    expect(await events('wms.package.unpacked')).toEqual([
      expect.objectContaining({ packageId: pkgE.id, orderId: E, outcome: 'restock' }),
    ]);
    expect(await invariants()).toEqual([]);
  }, 300_000);

  it('scenario 5: 298 packages on 2 courier manifests, wrong courier refused, 2 exceptions accepted, signature, dispatched', async () => {
    const bulk = JSON.parse(ids.bulk) as string[];
    const made = (
      await asAdmin(http().post('/wms/integrations/oms/stub-orders'))
        .send({
          locationId: ids.loc,
          count: 300,
          seed: 8805,
          prefix: `D${RUN}`,
          skuIds: bulk,
          maxLines: 2,
          maxQty: 1,
          courierAccountIds: ['XPRESSBEES', 'EKART'],
        })
        .expect(201)
    ).body as { created: number; orders: { orderId: string }[] };
    expect(made.created).toBe(300);
    const orderIds = made.orders.map((o) => o.orderId);
    const w = (
      await asAdmin(http().post('/wms/waves'))
        .send({ locationId: ids.loc, orderIds, criteria: { pickMode: 'auto', clusterSize: 10 } })
        .expect(201)
    ).body as { id: string };
    const released = (await asAdmin(http().post(`/wms/waves/${w.id}/release`)).expect(201))
      .body as {
      picklists: { id: string }[];
      excluded: unknown[];
    };
    expect(released.excluded).toEqual([]);
    for (const list of released.picklists) {
      const detail = (await asAdmin(http().get(`/wms/picklists/${list.id}`)).expect(200)).body as {
        lines: {
          id: string;
          binId: string;
          skuId: string;
          remaining: number;
          toteSlot: number | null;
        }[];
      };
      for (const line of detail.lines)
        await asAdmin(http().post(`/wms/picklists/${list.id}/confirm`))
          .send({ lineId: line.id, binId: line.binId, skuId: line.skuId, qty: line.remaining })
          .expect(201);
    }
    const packages: { id: string; awb: string; courier: string }[] = [];
    for (const orderId of orderIds) {
      const p = await packWhole(orderId);
      const [row] = await ds.query(
        `SELECT courier_account_id AS c FROM wms.packages WHERE id = $1`,
        [p.id],
      );
      packages.push({ ...p, courier: row.c });
    }
    expect(packages).toHaveLength(300);
    const del = packages.filter((p) => p.courier === 'XPRESSBEES');
    const bd = packages.filter((p) => p.courier === 'EKART');
    expect(del.length).toBeGreaterThan(2);
    expect(bd.length).toBeGreaterThan(2);

    // Delhivery on the web: everything but two boxes; a Bluedart box is refused.
    const mfDel = (
      await asAdmin(http().post('/wms/manifests'))
        .send({ locationId: ids.loc, courierAccountId: 'XPRESSBEES' })
        .expect(201)
    ).body as { id: string };
    const wrong = await asAdmin(http().post('/wms/dispatch/scan'))
      .send({ manifestId: mfDel.id, code: bd[0].awb })
      .expect(422);
    expect(errorOf(wrong)).toMatch(/^WRONG_COURIER/);
    const left = del.slice(-2);
    for (const p of del.slice(0, -2))
      await asAdmin(http().post('/wms/dispatch/scan'))
        .send({ manifestId: mfDel.id, code: p.awb })
        .expect(201);
    const again = (
      await asAdmin(http().post('/wms/dispatch/scan'))
        .send({ manifestId: mfDel.id, code: del[0].awb })
        .expect(201)
    ).body;
    expect(again.duplicate).toBe(true);

    // The 24-hour job flags the two boxes left behind (packed "yesterday").
    await ds.query(
      `UPDATE wms.packages SET closed_at = now() - interval '25 hours' WHERE id = ANY($1)`,
      [left.map((p) => p.id)],
    );
    const flagged = (
      await asAdmin(http().post('/wms/dispatch/exceptions/run')).send({}).expect(201)
    ).body;
    expect(flagged).toEqual({ flagged: 2 });
    const exceptionList = (
      await asAdmin(http().get('/wms/dispatch/exceptions'))
        .query({ location_id: ids.loc })
        .expect(200)
    ).body as { data: { id: string }[] };
    expect(exceptionList.data.map((p) => p.id).sort()).toEqual(left.map((p) => p.id).sort());

    // Closing needs the supervisor to accept the two exceptions; a floor user can't.
    await as('packer', http().post(`/wms/manifests/${mfDel.id}/close`))
      .send({})
      .expect(403);
    const unaccepted = await as('sup', http().post(`/wms/manifests/${mfDel.id}/close`))
      .send({})
      .expect(422);
    expect(errorOf(unaccepted)).toMatch(/^MANIFEST_EXCEPTIONS: 2 packed package/);
    const closed = (
      await as('sup', http().post(`/wms/manifests/${mfDel.id}/close`))
        .send({ acceptExceptions: true, reason: 'Two boxes re-taped, next pickup' })
        .expect(201)
    ).body;
    expect(closed).toMatchObject({
      status: 'closed',
      scannedCount: del.length - 2,
      exceptionCount: 2,
      exceptionsAcceptedByName: CODES.sup,
    });
    const signed = (
      await as('packer', http().post(`/wms/dispatch/${mfDel.id}/signature`))
        .send({ courierRepName: 'Ravi Kumar', vehicleNo: 'KA01AB1234' })
        .expect(201)
    ).body;
    expect(signed).toMatchObject({ dispatchedPackages: del.length - 2 });

    // Bluedart on the handheld: scans as offline events, close and signature.
    const mfBd = (
      await floor(http().post('/floor/manifests')).send({ courierAccountId: 'EKART' }).expect(200)
    ).body as { id: string; pending: unknown[] };
    expect(mfBd.pending).toHaveLength(bd.length);
    const scanEvents = bd.map((p, i) => ({
      clientEventId: cid('dscan'),
      kind: 'dispatch.scan',
      occurredAt: new Date(Date.now() - 600_000 + i * 1000).toISOString(),
      taskKind: 'dispatch',
      taskId: mfBd.id,
      payload: { code: p.awb },
    }));
    for (let i = 0; i < scanEvents.length; i += 200) {
      const res = await floor(http().post('/floor/sync'))
        .send({ events: scanEvents.slice(i, i + 200) })
        .expect(200);
      expect((res.body.results as { result: string }[]).every((r) => r.result === 'applied')).toBe(
        true,
      );
    }
    // A floor user closes with a supervisor's PIN (no exceptions on this one).
    await floor(http().post(`/floor/manifests/${mfBd.id}/close`))
      .send({})
      .expect(401);
    const token = (
      await floor(http().post('/floor/supervisor-pin'))
        .send({ employeeCode: CODES.sup, pin: '5926', permission: 'wms.dispatch.close' })
        .expect(200)
    ).body.supervisorToken as string;
    await floor(http().post(`/floor/manifests/${mfBd.id}/close`))
      .set('x-floor-supervisor', token)
      .send({})
      .expect(200);
    const signature = (
      await floor(http().post('/floor/files'))
        .field('kind', 'signature')
        .field('ownerKind', 'manifest')
        .field('ownerId', mfBd.id)
        .attach('file', PIXEL, { filename: 'sig.png', contentType: 'image/png' })
        .expect(200)
    ).body.id as string;
    const sig = (
      await floor(http().post('/floor/sync'))
        .send({
          events: [
            {
              clientEventId: cid('dsig'),
              kind: 'dispatch.signature',
              occurredAt: new Date().toISOString(),
              taskKind: 'dispatch',
              taskId: mfBd.id,
              payload: { courierRepName: 'Sunil', signatureFileId: signature },
            },
          ],
        })
        .expect(200)
    ).body.results[0];
    expect(sig).toMatchObject({ result: 'applied' });

    // 298 packages dispatched on two manifests; ledger packed → dispatched; read-only after.
    const [counts] = await ds.query(
      `SELECT count(*) FILTER (WHERE p.status = 'dispatched')::int AS dispatched,
              count(*) FILTER (WHERE p.status = 'closed')::int AS packed,
              count(DISTINCT p.manifest_id) FILTER (WHERE p.status = 'dispatched')::int AS manifests
         FROM wms.packages p WHERE p.organisation_id = $1 AND p.order_id = ANY($2)`,
      [ORG, orderIds],
    );
    expect(counts).toEqual({ dispatched: 298, packed: 2, manifests: 2 });
    const [ledger] = await ds.query(
      `SELECT coalesce(sum(qty), 0)::float AS qty FROM wms.stock_ledger WHERE organisation_id = $1
          AND reason_code = 'dispatch' AND from_state = 'packed' AND to_state = 'dispatched'`,
      [ORG],
    );
    const [units] = await ds.query(
      `SELECT coalesce(sum(pi.qty), 0)::float AS qty FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
        WHERE p.organisation_id = $1 AND p.status = 'dispatched'`,
      [ORG],
    );
    expect(ledger.qty).toBe(units.qty);
    const completed = await events('wms.dispatch.completed');
    expect(completed).toHaveLength(2);
    expect(
      completed.reduce((s: number, e: { packageIds: unknown[] }) => s + e.packageIds.length, 0),
    ).toBe(298);
    expect(completed[0]).toMatchObject({
      courierAccountId: 'XPRESSBEES',
      signature: { courierRepName: 'Ravi Kumar', vehicleNo: 'KA01AB1234' },
    });
    const ro = await asAdmin(http().post(`/wms/packages/${del[0].id}/unpack`))
      .send({ reason: 'try after dispatch' })
      .expect(409);
    expect(errorOf(ro)).toMatch(/^ALREADY_MANIFESTED/);
    const log = (
      await asAdmin(http().get('/wms/dispatch/log')).query({ location_id: ids.loc }).expect(200)
    ).body as { data: { packageCount: number; exceptionCount: number }[] };
    expect(log.data.map((l) => l.packageCount).sort((a, b) => a - b)).toEqual(
      [del.length - 2, bd.length].sort((a, b) => a - b),
    );
    const dash = (
      await asAdmin(http().get('/wms/dashboard/summary'))
        .query({ location_id: ids.loc })
        .expect(200)
    ).body.outbound;
    expect(dash.dispatch).toMatchObject({ dispatchedPackagesToday: 298, exceptions: 2 });
    // Scenario 4 left 4 packed boxes (A, B × 2, D) for other couriers, plus the 2 exceptions.
    expect(dash.packing.awaitingManifest).toBe(6);
    expect(await invariants()).toEqual([]);
  }, 1_800_000);
});
