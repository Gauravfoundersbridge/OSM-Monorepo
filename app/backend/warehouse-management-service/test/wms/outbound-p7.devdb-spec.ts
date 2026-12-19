/**
 * P7-QA-01 (task.md §15, §16) against the configured development database, through the real
 * app (AppModule + HTTP), in a throwaway tenant created per run:
 *
 * - scenario 10 (FEFO): three batches; the pick list takes the earliest; a batch inside the
 *   order's minimum shelf life is skipped;
 * - scenario 3 (allocation and picking): 300 allocated orders (stub OMS); a cut-off wave makes
 *   single, batch and cluster lists; two pickers work offline for 20 minutes and sync in order;
 *   one short pick → `wms.picklist.short_pick`, count task, order flagged short for OMS to split;
 * - load: a wave of 2,000 orders / 6,000+ lines released in under 30 s (§15 "Wave release").
 *
 * Not part of `npm test` or `npm run test:e2e`: run it with `npm run test:devdb` (its own jest
 * config). It writes into the `wms` schema of POSTGRES_DATABASE (a new tenant each run, nothing
 * else touched); reseed afterwards with `npm run db:setup` if you want a clean dev schema.
 * Unlike the `*.e2e-spec.ts` suites it needs no CREATEDB: it uses the database in `.env` as is.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { SkusService } from '../../src/catalogue/skus/skus';
import { systemCtx } from '../../src/common/request-context';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../../src/database/migrations';
import { HttpExceptionFilter } from '../../src/exceptions/http-exception.filter';
import { LedgerService } from '../../src/inventory/ledger/ledger.service';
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

/** §15: 2,000 orders / 6,000 lines into pick lists in < 30 s. */
const LOAD_ORDERS = 2000;
const LOAD_MIN_LINES = 6000;
const RELEASE_LIMIT_MS = 30_000;
/**
 * Deterministic stub seed: 2,000 orders of 1–10 lines (60 % single-line) over 60 SKUs gives
 * 6,235 and 6,187 lines with these seeds (the generator's mean is 3.0 lines per order).
 */
const LOAD_SEEDS = { auto: 20261223, single: 20261220 };

const RUN = Date.now().toString(36).toUpperCase().slice(-6);
const ORG = randomUUID();
const U = { admin: randomUUID(), pickA: randomUUID(), pickB: randomUUID() };

const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

interface PickLine {
  id: string;
  orderId: string;
  orderLineId: string;
  skuId: string;
  binId: string;
  batchId: string | null;
  qtyToPick: number;
  toteSlot: number | null;
}
interface PicklistRef {
  id: string;
  kind: string;
  orderCount: number;
}

describe('P7-QA-01: scenarios 3 and 10, 2,000-order wave release (dev database, HTTP)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const ids: Record<string, string> = {};
  const timings: Record<string, Record<string, number>> = {};
  const http = () => request(app.getHttpServer());
  const asAdmin = (r: request.Test) =>
    r.set('x-organisation-id', ORG).set('x-wms-user', `adm-${RUN}`.toLowerCase());
  const restoreError = console.error;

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
  const stub = async (body: Record<string, unknown>) =>
    (
      await asAdmin(http().post('/wms/integrations/oms/stub-orders'))
        .send({ locationId: ids.loc, ...body })
        .expect(201)
    ).body as {
      created: number;
      skipped: number;
      orders: { orderId: string; lines: number; units: number; result: string }[];
    };
  const wave = async (body: Record<string, unknown>) =>
    (
      await asAdmin(http().post('/wms/waves'))
        .send({ locationId: ids.loc, ...body })
        .expect(201)
    ).body as { id: string; orders: number; lines: number; excluded: unknown[] };
  const release = async (id: string) =>
    (await asAdmin(http().post(`/wms/waves/${id}/release`)).expect(201)).body as {
      status: string;
      orders: number;
      lines: number;
      units: number;
      picklists: { id: string; kind: string }[];
      excluded: unknown[];
    };

  beforeAll(async () => {
    // log-tracer is not running in a dev box: keep its delivery failures out of the output.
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
    // AppModule has no migrations list (showMigrations() can't tell): compare names instead.
    const applied = new Set(
      (await ds.query(`SELECT name FROM public.${WMS_MIGRATIONS_TABLE}`)).map(
        (r: { name: string }) => r.name,
      ),
    );
    const pending = WMS_MIGRATIONS.map((m) => m.name).filter((n) => !applied.has(n));
    if (pending.length)
      throw new Error(`Pending WMS migrations (${pending.join(', ')}): run npm run migration:run`);
    const sys = systemCtx(ORG);

    await ds.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, $2, 'P7 QA tenant')`, [
      ORG,
      `P7QA-${RUN}`,
    ]);
    const refs = app.get(ReferenceDataService);
    await refs.create(sys, ReasonCode, 'reason_code', {
      kind: 'short_pick',
      code: 'not_found',
      label: 'Not found',
    });

    ids.loc = (
      await app
        .get(WarehousesService)
        .create(sys, { code: `QA-${RUN}`, name: 'P7 QA warehouse', kind: 'warehouse' })
    ).id;
    const zones = app.get(ZonesService);
    const pka = await zones.create(sys, {
      locationId: ids.loc,
      code: 'PKA',
      name: 'Pick A',
      kind: 'pick',
      pickSequenceStart: 1000,
    });
    const pkb = await zones.create(sys, {
      locationId: ids.loc,
      code: 'PKB',
      name: 'Pick B',
      kind: 'pick',
      pickSequenceStart: 5000,
    });
    const shelf = await app.get(BinTypesService).create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 2000,
    });
    for (const zoneId of [pka.id, pkb.id])
      await app.get(BinsService).bulkCreate(sys, {
        locationId: ids.loc,
        zoneId,
        binTypeId: shelf.id,
        aisles: { from: 1, to: 2 },
        racks: { from: 1, to: 5 },
        shelves: { from: 'A', to: 'C' },
        bins: { from: 1, to: 4 },
        mixedSkuAllowed: true,
        mixedBatchAllowed: true,
      });
    const bins: string[] = (
      await ds.query(`SELECT id FROM wms.bins WHERE location_id = $1 ORDER BY random()`, [ids.loc])
    ).map((b: { id: string }) => b.id);
    let nextBin = 0;
    const takeBin = () => bins[nextBin++ % bins.length];

    const skus = app.get(SkusService);
    const commands = app.get(StockCommandsService);
    const ledger = app.get(LedgerService);
    const mkSku = async (code: string, batch: boolean) =>
      (
        await skus.create(sys, {
          code,
          name: code,
          category: 'QA',
          itemClass: batch ? 'supplement' : 'general',
          standardCostPaise: '1000',
          isBatchTracked: batch,
          isExpiryTracked: batch,
        })
      ).id;
    const mkBatch = async (skuId: string, batchNo: string, expiresOn: string) =>
      (await commands.createBatch(sys, { skuId, batchNo, expiresOn, unitCostPaise: '500' })).id;
    const opening = (
      lines: { skuId: string; batchId?: string; binId: string; qty: number }[],
      tag: string,
    ) =>
      ledger.post({
        organisationId: ORG,
        locationId: ids.loc,
        reasonCode: 'opening_balance',
        documentKind: 'stock_import',
        documentId: `P7QA-${RUN}-${tag}`,
        actorUserId: null,
        lines: lines.map((l) => ({
          skuId: l.skuId,
          batchId: l.batchId,
          toBinId: l.binId,
          toState: 'available' as const,
          qty: l.qty,
        })),
      });

    // Scenario 10: one batch-tracked SKU, three batches in three bins.
    ids.fefo = await mkSku(`QA-${RUN}-F`, true);
    ids.fSoon = await mkBatch(ids.fefo, 'F-SOON', day(20));
    ids.fMid = await mkBatch(ids.fefo, 'F-MID', day(120));
    ids.fLate = await mkBatch(ids.fefo, 'F-LATE', day(400));
    await opening(
      [
        { skuId: ids.fefo, batchId: ids.fLate, binId: takeBin(), qty: 10 },
        { skuId: ids.fefo, batchId: ids.fMid, binId: takeBin(), qty: 10 },
        { skuId: ids.fefo, batchId: ids.fSoon, binId: takeBin(), qty: 10 },
      ],
      'F',
    );

    // Scenario 3: 12 SKUs (4 batch-tracked), plenty of stock in two bins each.
    // Load: 60 SKUs (20 batch-tracked with two batches), 2 positions × 400 units each.
    const stockFor = async (prefix: string, count: number, batchEvery: number, qty: number) => {
      const made: string[] = [];
      const lines: { skuId: string; batchId?: string; binId: string; qty: number }[] = [];
      for (let i = 1; i <= count; i++) {
        const batch = i % batchEvery === 0;
        const id = await mkSku(`${prefix}-${String(i).padStart(3, '0')}`, batch);
        made.push(id);
        if (batch) {
          const early = await mkBatch(id, `${prefix}-${i}-E`, day(200 + i));
          const late = await mkBatch(id, `${prefix}-${i}-L`, day(500 + i));
          lines.push({ skuId: id, batchId: early, binId: takeBin(), qty });
          lines.push({ skuId: id, batchId: late, binId: takeBin(), qty });
        } else {
          lines.push({ skuId: id, binId: takeBin(), qty });
          lines.push({ skuId: id, binId: takeBin(), qty });
        }
      }
      for (let i = 0; i < lines.length; i += 40)
        await opening(lines.slice(i, i + 40), `${prefix}-${i}`);
      return made;
    };
    ids.s3Skus = JSON.stringify(await stockFor(`QA-${RUN}-S`, 12, 3, 200));
    ids.loadSkus = JSON.stringify(await stockFor(`QA-${RUN}-L`, 60, 3, 400));

    const scope = (userId: string, code: string, role: string, locationId: string | null) =>
      ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [ORG, userId, code, role, locationId],
      );
    await scope(U.admin, `adm-${RUN}`.toLowerCase(), 'warehouse_manager', null);
    await scope(U.pickA, `pka-${RUN}`.toLowerCase(), 'floor', ids.loc);
    await scope(U.pickB, `pkb-${RUN}`.toLowerCase(), 'floor', ids.loc);

    await asAdmin(http().post('/wms/totes'))
      .send({
        locationId: ids.loc,
        codes: Array.from({ length: 60 }, (_, i) => `T${RUN}-${String(i + 1).padStart(2, '0')}`),
      })
      .expect(201);
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    (console.error as jest.Mock).mockRestore?.();
    console.log(
      `P7-QA-01 timings (ms): ${JSON.stringify(timings)} · tenant ${ORG} · run ${RUN} (reseed with npm run db:setup)`,
    );
  });

  it('scenario 10: FEFO takes the earliest batch; a batch inside the minimum shelf life is skipped', async () => {
    const plain = await stub({
      count: 1,
      seed: 1,
      prefix: `F${RUN}A`,
      skuIds: [ids.fefo],
      maxQty: 2,
    });
    const strict = await stub({
      count: 1,
      seed: 2,
      prefix: `F${RUN}B`,
      skuIds: [ids.fefo],
      maxQty: 2,
      minShelfLifeDays: 60,
    });
    const veryStrict = await stub({
      count: 1,
      seed: 3,
      prefix: `F${RUN}C`,
      skuIds: [ids.fefo],
      maxQty: 2,
      minShelfLifeDays: 200,
    });
    const [a, b, c] = [plain, strict, veryStrict].map((s) => s.orders[0].orderId);

    const preview = (
      await asAdmin(http().post('/wms/waves/preview'))
        .send({ locationId: ids.loc, orderIds: [a, b, c], criteria: { pickMode: 'single' } })
        .expect(201)
    ).body as { picklists: { lines: { orderId: string; batchId: string }[] }[] };
    const batchOf = (lines: { orderId: string; batchId: string }[], orderId: string) =>
      lines.find((l) => l.orderId === orderId)?.batchId;
    const planned = preview.picklists.flatMap((p) => p.lines);
    expect(batchOf(planned, a)).toBe(ids.fSoon);
    expect(batchOf(planned, b)).toBe(ids.fMid);
    expect(batchOf(planned, c)).toBe(ids.fLate);

    const w = await wave({ orderIds: [a, b, c], criteria: { pickMode: 'single' } });
    const released = await release(w.id);
    expect(released).toMatchObject({ status: 'released', orders: 3, excluded: [] });
    const pinned: { owner_id: string; batch_id: string }[] = await ds.query(
      `SELECT owner_id, batch_id FROM wms.reservations
        WHERE organisation_id = $1 AND status = 'active' AND sku_id = $2`,
      [ORG, ids.fefo],
    );
    const pinnedBatch = (orderId: string) =>
      pinned.find((r) => r.owner_id.startsWith(`${orderId}-`))?.batch_id;
    expect(pinnedBatch(a)).toBe(ids.fSoon);
    expect(pinnedBatch(b)).toBe(ids.fMid);
    expect(pinnedBatch(c)).toBe(ids.fLate);
    expect(await invariants()).toEqual([]);
  }, 120_000);

  it('scenario 3: 300 orders, a cut-off wave of single, batch and cluster lists, two pickers offline 20 min, one short pick', async () => {
    const s3Skus = JSON.parse(ids.s3Skus) as string[];
    const made = await stub({
      count: 300,
      seed: 3003,
      prefix: `S${RUN}`,
      skuIds: s3Skus,
      maxLines: 3,
      maxQty: 2,
      cutoffWithinHours: 2,
    });
    expect(made.created).toBe(300);

    // Cut-off wave (everything due within 2 h). Pick a cluster size that leaves one order
    // over, so `auto` makes single, batch and cluster lists.
    const criteria = { cutoffWithinHours: 2, pickMode: 'auto', clusterSize: 8 };
    const preview = (
      await asAdmin(http().post('/wms/waves/preview'))
        .send({ locationId: ids.loc, criteria })
        .expect(201)
    ).body as { totals: { orders: number }; picklists: { kind: string; orderIds: string[] }[] };
    expect(preview.totals.orders).toBe(300);
    const rest = preview.picklists
      .filter((p) => p.kind !== 'batch')
      .reduce((s, p) => s + p.orderIds.length, 0);
    const clusterSize = [8, 7, 6, 9, 10, 11, 12, 5, 13, 14, 15, 4, 3].find((n) => rest % n === 1);
    expect(clusterSize).toBeDefined();
    const w = await wave({ criteria: { ...criteria, clusterSize } });
    expect(w.orders).toBe(300);
    const released = await release(w.id);
    expect(released.status).toBe('released');
    expect(new Set(released.picklists.map((p) => p.kind))).toEqual(
      new Set(['single', 'batch', 'cluster']),
    );
    expect(
      await events('wms.picklist.created').then(
        (e) => e.filter((p: Record<string, unknown>) => p.waveId === w.id).length,
      ),
    ).toBe(released.picklists.length);

    // Two handhelds, two pickers.
    const enrol = async (label: string) => {
      const created = await asAdmin(http().post('/wms/devices'))
        .send({ locationId: ids.loc, label })
        .expect(201);
      const reg = await http()
        .post('/floor/devices/register')
        .send({ code: created.body.registrationCode, os: 'Android 13', model: 'TC52' })
        .expect(200);
      return reg.body.deviceToken as string;
    };
    const signIn = async (device: string, userId: string, code: string, pin: string) => {
      await asAdmin(http().post(`/wms/floor-users/${userId}/pin`))
        .send({ pin })
        .expect(201);
      const res = await http()
        .post('/floor/login')
        .set('x-floor-device', device)
        .send({ employeeCode: code, pin })
        .expect(200);
      return res.body.sessionToken as string;
    };
    // Registration and PIN entry are rate-limited by client address across runs (dev DB only).
    await ds.query(
      `DELETE FROM wms.floor_rate_limits WHERE bucket ~ '^(register|pin):ip:(::ffff:)?127\\.0\\.0\\.1$'`,
    );
    const devA = await enrol(`HH-A-${RUN}`);
    const devB = await enrol(`HH-B-${RUN}`);
    const pickers = [
      { device: devA, session: await signIn(devA, U.pickA, `pka-${RUN}`.toLowerCase(), '4821') },
      { device: devB, session: await signIn(devB, U.pickB, `pkb-${RUN}`.toLowerCase(), '6142') },
    ];
    const floor = (p: (typeof pickers)[number], r: request.Test) =>
      r.set('x-floor-device', p.device).set('x-floor-session', p.session);

    // Picker A: a batch list and a cluster list; picker B: the single list and a cluster list.
    const lists = released.picklists as PicklistRef[];
    const byKind = (k: string) => lists.filter((p) => p.kind === k);
    const plan = [
      [byKind('batch')[0], byKind('cluster')[0]],
      [byKind('single')[0], byKind('cluster')[1]],
    ];

    // Claimed and downloaded online, then 20 minutes offline: every scan is queued.
    const t0 = Date.now() - 20 * 60_000;
    let tick = 0;
    const at = () => new Date(t0 + (tick += 2_000)).toISOString();
    let n = 0;
    const cid = (tag: string) => `${tag}-${RUN}-${String(n++).padStart(5, '0')}`;
    let shortLine: PickLine | null = null;
    let shortList = '';
    let toteNo = 0;
    const queues: Record<string, unknown>[][] = [[], []];
    for (const [pi, picker] of pickers.entries()) {
      for (const list of plan[pi]) {
        await floor(picker, http().post('/floor/claim'))
          .send({ taskKind: 'pick', taskId: list.id })
          .expect(200);
        const detail = (await floor(picker, http().get(`/floor/picklists/${list.id}`)).expect(200))
          .body as { kind: string; orderCount: number; lines: PickLine[] };
        const slots = detail.kind === 'cluster' ? detail.orderCount : 1;
        const pick = (kind: string, payload: Record<string, unknown>) =>
          queues[pi].push({
            clientEventId: cid(kind.replace('.', '')),
            kind,
            occurredAt: at(),
            taskKind: 'pick',
            taskId: list.id,
            payload,
          });
        pick('pick.totes', {
          toteCodes: Array.from(
            { length: slots },
            () => `T${RUN}-${String(++toteNo).padStart(2, '0')}`,
          ),
        });
        for (const line of detail.lines) {
          if (!shortLine && pi === 0 && detail.kind === 'cluster') {
            shortLine = line;
            shortList = list.id;
            pick('pick.short', { lineId: line.id, reasonCode: 'not_found', note: 'bin empty' });
            continue;
          }
          pick('pick.confirm', {
            lineId: line.id,
            binId: line.binId,
            skuId: line.skuId,
            ...(line.batchId ? { batchId: line.batchId } : {}),
            qty: line.qtyToPick,
            ...(line.toteSlot ? { toteSlot: line.toteSlot } : {}),
          });
        }
        pick('pick.complete', {});
      }
    }
    expect(shortLine).not.toBeNull();

    // Back online: each handheld drains its outbox in order (≤ 200 events per request).
    for (const [pi, picker] of pickers.entries()) {
      const q = queues[pi];
      for (let i = 0; i < q.length; i += 200) {
        const res = await floor(picker, http().post('/floor/sync'))
          .send({ events: q.slice(i, i + 200) })
          .expect(200);
        const bad = (res.body.results as { result: string; error?: string }[]).filter(
          (r) => r.result !== 'applied',
        );
        expect(bad).toEqual([]);
      }
      // A replay of the whole outbox changes nothing.
      const replay = await floor(picker, http().post('/floor/sync'))
        .send({ events: q.slice(0, 200) })
        .expect(200);
      expect(
        (replay.body.results as { result: string }[]).every((r) => r.result === 'duplicate'),
      ).toBe(true);
    }

    for (const list of plan.flat()) {
      const pl = (await asAdmin(http().get(`/wms/picklists/${list.id}`)).expect(200)).body;
      expect(pl.status).toBe('completed');
    }
    // Picks are recorded at the device's time, in the order they were scanned.
    const picks: { occurred_at: Date }[] = await ds.query(
      `SELECT occurred_at FROM wms.stock_ledger WHERE organisation_id = $1 AND reason_code = 'pick'
        ORDER BY recorded_at, id`,
      [ORG],
    );
    expect(picks.length).toBeGreaterThan(0);
    const times = picks.map((p) => new Date(p.occurred_at).getTime());
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(Math.max(...times)).toBeLessThan(Date.now() - 10 * 60_000);

    // The short pick: event for OMS (split), count task on the bin, order flagged short.
    const sl = shortLine as unknown as PickLine;
    const shorts = await events('wms.picklist.short_pick');
    expect(shorts).toEqual([
      expect.objectContaining({
        picklistId: shortList,
        orderId: sl.orderId,
        qtyShort: sl.qtyToPick,
        reasonCode: 'not_found',
      }),
    ]);
    const tasks = await ds.query(
      `SELECT bin_id, source, status FROM wms.count_tasks WHERE organisation_id = $1`,
      [ORG],
    );
    expect(tasks).toEqual([{ bin_id: sl.binId, source: 'short_pick', status: 'open' }]);
    const [order] = await ds.query(
      `SELECT has_short FROM wms.outbound_orders WHERE organisation_id = $1 AND order_id = $2`,
      [ORG, sl.orderId],
    );
    expect(order.has_short).toBe(true);
    expect(await events('wms.picklist.completed')).toHaveLength(4);
    expect(await invariants()).toEqual([]);

    // The warehouse dashboard's outbound block (P7) reads the same state, for a floor user too.
    const dash = (
      await http()
        .get('/wms/dashboard/summary')
        .query({ location_id: ids.loc })
        .set('x-organisation-id', ORG)
        .set('x-wms-user', `pka-${RUN}`.toLowerCase())
        .expect(200)
    ).body;
    expect(dash.inventoryValuePaise).toBeUndefined();
    expect(dash.outbound).toMatchObject({
      draftWaves: 0,
      shortLinesToday: 1,
      shortUnitsToday: sl.qtyToPick,
      openShortCounts: 1,
      ordersWithShort: 1,
    });
    const stage = (k: string) =>
      dash.outbound.stages.find((x: { stage: string }) => x.stage === k).orders;
    const byStatus: { status: string; n: number }[] = await ds.query(
      `SELECT status, count(*)::int AS n FROM wms.outbound_orders
        WHERE organisation_id = $1 AND location_id = $2 GROUP BY status`,
      [ORG, ids.loc],
    );
    for (const k of ['ready', 'waved', 'picking', 'picked'])
      expect(stage(k)).toBe(byStatus.find((r) => r.status === k)?.n ?? 0);
    expect(stage('picked')).toBeGreaterThan(0);
    const [listCounts] = await ds.query(
      `SELECT count(*) FILTER (WHERE status IN ('open', 'assigned', 'in_progress'))::int AS open,
              count(*) FILTER (WHERE status = 'open' AND assigned_to IS NULL)::int AS unassigned
         FROM wms.picklists WHERE organisation_id = $1 AND location_id = $2`,
      [ORG, ids.loc],
    );
    // This wave's lists minus the four picked, plus whatever earlier tests left open.
    expect(dash.outbound.openPicklists).toBe(listCounts.open);
    expect(dash.outbound.openPicklists).toBeGreaterThanOrEqual(released.picklists.length - 4);
    expect(dash.outbound.unassignedPicklists).toBe(listCounts.unassigned);
  }, 300_000);

  it.each([
    // The usual shape: batch lists for same-SKU single-line orders, clusters of 8 for the rest.
    { mode: 'auto', criteria: { pickMode: 'auto', clusterSize: 8 }, seed: LOAD_SEEDS.auto },
    // Worst case for release: one pick list (posting, events) per order.
    { mode: 'single', criteria: { pickMode: 'single' }, seed: LOAD_SEEDS.single },
  ])(
    `load ($mode lists): a wave of ${LOAD_ORDERS} orders / ${LOAD_MIN_LINES}+ lines is released in under 30 s`,
    async ({ mode, criteria, seed }) => {
      const loadSkus = JSON.parse(ids.loadSkus) as string[];
      const timing: Record<string, number> = {};
      timings[mode] = timing;
      let t = performance.now();
      const made = await stub({
        count: LOAD_ORDERS,
        seed,
        prefix: `L${mode === 'auto' ? 'A' : 'S'}${RUN}`,
        skuIds: loadSkus,
        maxLines: 10,
        maxQty: 2,
        cutoffWithinHours: 8,
      });
      timing.stubOrders = Math.round(performance.now() - t);
      expect(made.created).toBe(LOAD_ORDERS);
      const orderIds = made.orders.map((o) => o.orderId);
      const lines = made.orders.reduce((s, o) => s + o.lines, 0);
      expect(lines).toBeGreaterThanOrEqual(LOAD_MIN_LINES);

      t = performance.now();
      const w = await wave({ orderIds, criteria });
      timing.createWave = Math.round(performance.now() - t);
      expect(w).toMatchObject({ orders: LOAD_ORDERS, lines, excluded: [] });

      t = performance.now();
      const released = await release(w.id);
      timing.release = Math.round(performance.now() - t);
      timing.releaseOrders = released.orders;
      timing.releaseLines = released.lines;
      timing.releasePicklists = released.picklists.length;
      expect(released).toMatchObject({
        status: 'released',
        orders: LOAD_ORDERS,
        lines,
        excluded: [],
      });

      const [written] = await ds.query(
        `SELECT count(*)::int AS lines, count(DISTINCT pl.picklist_id)::int AS lists,
              count(*) FILTER (WHERE r.bin_id IS NULL)::int AS unpinned
         FROM wms.picklist_lines pl JOIN wms.picklists p ON p.id = pl.picklist_id
         LEFT JOIN wms.reservations r ON r.id = pl.reservation_id
        WHERE p.wave_id = $1`,
        [w.id],
      );
      expect(written.lists).toBe(released.picklists.length);
      expect(written.lines).toBeGreaterThanOrEqual(lines);
      expect(written.unpinned).toBe(0);
      expect(await invariants()).toEqual([]);
      expect(timing.release).toBeLessThan(RELEASE_LIMIT_MS);
    },
    1_800_000,
  );
});
