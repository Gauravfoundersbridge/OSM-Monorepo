/**
 * Stock engine integration tests (P3-QA-01..04) against a real PostgreSQL. They create and
 * migrate a throwaway database `wms_it` (dropped and recreated each run) using the
 * POSTGRES_* settings from the environment or the service's local `.env`; the suite is
 * skipped when no database password is configured.
 */
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { AuditService } from '../src/audit/audit.service';
import { SkusService } from '../src/catalogue/skus/skus';
import { Ctx, systemCtx } from '../src/common/request-context';
import { WMS_ENTITIES } from '../src/database/entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../src/database/migrations';
import { LedgerService } from '../src/inventory/ledger/ledger.service';
import { ReservationsService } from '../src/inventory/reservations/reservations.service';
import { StockCommandsService } from '../src/inventory/stock-commands.service';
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

const DB = 'wms_it';
const ORG = '00000000-0000-4000-8000-00000000a001';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

suite('stock engine (PostgreSQL)', () => {
  let ds: DataSource;
  let ledger: LedgerService;
  let reservations: ReservationsService;
  let commands: StockCommandsService;
  let bins: BinsService;
  let close: () => Promise<void>;
  const ctx: Ctx = systemCtx(ORG);
  const ids: Record<string, string> = {};

  const ledgerRows = async (): Promise<number> =>
    (await ds.query(`SELECT count(*)::int AS n FROM wms.stock_ledger`))[0].n;
  const qty = async (binCode: string, skuId: string, state = 'available'): Promise<number> =>
    (
      await ds.query(
        `SELECT coalesce(sum(i.qty), 0)::float AS q FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
          WHERE b.code = $1 AND i.sku_id = $2 AND i.state = $3`,
        [binCode, skuId, state],
      )
    )[0].q;
  const summary = async (skuId: string) =>
    (
      await ds.query(
        `SELECT sellable_available_qty::float AS sellable, reserved_unpinned_qty::float AS claimed, on_hand_qty::float AS on_hand
           FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
        [ids.loc, skuId],
      )
    )[0];
  const receive = (skuId: string, binId: string, q: number, extra: Record<string, unknown> = {}) =>
    ledger.post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: `IT-${Math.random()}`,
      actorUserId: null,
      lines: [
        { skuId, toBinId: binId, toState: 'available', qty: q, unitCostPaise: '1000', ...extra },
      ],
    });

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
          extra: { max: 25 },
        }),
      ],
      providers: [
        AuditService,
        OutboxService,
        LedgerService,
        ReservationsService,
        StockCommandsService,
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
    commands = app.get(StockCommandsService);
    bins = app.get(BinsService);

    await ds.query(
      `INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'IT', 'Integration tenant')`,
      [ORG],
    );
    await app
      .get(ReferenceDataService)
      .create(ctx, ReasonCode, 'reason_code', {
        kind: 'block',
        code: 'maintenance',
        label: 'Maintenance',
      });
    const wh = app.get(WarehousesService);
    ids.loc = (
      await wh.create(ctx, { code: 'IT-WH1', name: 'IT warehouse', kind: 'warehouse' })
    ).id;
    ids.loc2 = (
      await wh.create(ctx, { code: 'IT-WH2', name: 'IT warehouse 2', kind: 'warehouse' })
    ).id;
    const zones = app.get(ZonesService);
    const pickZone = await zones.create(ctx, {
      locationId: ids.loc,
      code: 'PCK',
      name: 'Pick',
      kind: 'pick',
    });
    const rcvZone = await zones.create(ctx, {
      locationId: ids.loc,
      code: 'RCV',
      name: 'Receiving',
      kind: 'receiving',
    });
    const types = app.get(BinTypesService);
    const shelf = await types.create(ctx, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 100,
    });
    const floor = await types.create(ctx, {
      code: 'FLOOR',
      name: 'Floor',
      kind: 'floor',
      capacityMeasure: 'units',
      defaultCapacityUnits: 100000,
    });
    await bins.bulkCreate(ctx, {
      locationId: ids.loc,
      zoneId: pickZone.id,
      binTypeId: shelf.id,
      aisles: { from: 1, to: 1 },
      racks: { from: 1, to: 1 },
      shelves: { from: 'A', to: 'A' },
      bins: { from: 1, to: 6 },
    });
    await bins.bulkCreate(ctx, {
      locationId: ids.loc,
      zoneId: rcvZone.id,
      binTypeId: floor.id,
      aisles: { from: 1, to: 1 },
      racks: { from: 1, to: 1 },
      shelves: { from: 'A', to: 'A' },
      bins: { from: 1, to: 2 },
    });
    for (const b of await ds.query(`SELECT id, code FROM wms.bins WHERE location_id = $1`, [
      ids.loc,
    ]))
      ids[b.code] = b.id;
    const skus = app.get(SkusService);
    ids.plain = (
      await skus.create(ctx, {
        code: 'IT-PLAIN',
        name: 'Plain',
        category: 'Test',
        standardCostPaise: '1000',
      })
    ).id;
    ids.plain2 = (
      await skus.create(ctx, {
        code: 'IT-PLAIN2',
        name: 'Plain 2',
        category: 'Test',
        standardCostPaise: '500',
      })
    ).id;
    ids.exp = (
      await skus.create(ctx, {
        code: 'IT-EXP',
        name: 'Expiring',
        category: 'Test',
        isExpiryTracked: true,
        standardCostPaise: '2000',
      })
    ).id;
  }, 120_000);

  afterAll(async () => close?.());

  it('posts an opening balance into positions, summary, cost layers and the ledger', async () => {
    const before = await ledgerRows();
    const result = await receive(ids.plain, ids['PCK-01-01-A-1'], 40);
    expect(result.replayed).toBe(false);
    expect(await ledgerRows()).toBe(before + 1);
    expect(await qty('PCK-01-01-A-1', ids.plain)).toBe(40);
    expect(await summary(ids.plain)).toMatchObject({ sellable: 40, on_hand: 40 });
    const [layer] = await ds.query(
      `SELECT qty_remaining::float AS q FROM wms.cost_layers WHERE sku_id = $1`,
      [ids.plain],
    );
    expect(layer.q).toBe(40);
    const [event] = await ds.query(
      `SELECT event_type FROM wms.outbox_events ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(event.event_type).toBe('wms.stock.changed');
  });

  it('replays an idempotent posting without writing twice', async () => {
    const post = () =>
      ledger.post({
        organisationId: ORG,
        locationId: ids.loc,
        reasonCode: 'move',
        documentKind: 'move_task',
        documentId: 'MV-1',
        actorUserId: null,
        clientEventId: 'it-move-1',
        lines: [
          {
            skuId: ids.plain,
            fromBinId: ids['PCK-01-01-A-1'],
            toBinId: ids['PCK-01-01-A-2'],
            fromState: 'available',
            toState: 'available',
            qty: 5,
          },
        ],
      });
    const first = await post();
    const rows = await ledgerRows();
    const second = await post();
    expect(second).toMatchObject({ postingId: first.postingId, replayed: true });
    expect(await ledgerRows()).toBe(rows);
    expect(await qty('PCK-01-01-A-2', ids.plain)).toBe(5);
  });

  it('keeps the ledger append-only', async () => {
    await expect(ds.query(`UPDATE wms.stock_ledger SET qty = 1`)).rejects.toThrow(
      /append-only|not allowed|reject/i,
    );
    await expect(ds.query(`DELETE FROM wms.stock_ledger`)).rejects.toThrow(
      /append-only|not allowed|reject/i,
    );
  });

  it('rejects moving more than is there and writes nothing', async () => {
    const rows = await ledgerRows();
    await expect(
      ledger.post({
        organisationId: ORG,
        locationId: ids.loc,
        reasonCode: 'move',
        documentKind: 'move_task',
        documentId: 'MV-2',
        actorUserId: null,
        lines: [
          {
            skuId: ids.plain,
            fromBinId: ids['PCK-01-01-A-2'],
            toBinId: ids['PCK-01-01-A-3'],
            fromState: 'available',
            toState: 'available',
            qty: 6,
          },
        ],
      }),
    ).rejects.toThrow(/INSUFFICIENT_AVAILABLE/);
    expect(await ledgerRows()).toBe(rows);
    expect(await qty('PCK-01-01-A-2', ids.plain)).toBe(5);
  });

  it('enforces batch, expiry, capacity, mixing and blocked-bin rules', async () => {
    await expect(receive(ids.exp, ids['PCK-01-01-A-4'], 1)).rejects.toThrow(/BATCH_REQUIRED/);
    await expect(commands.createBatch(ctx, { skuId: ids.exp, batchNo: 'NOEXP' })).rejects.toThrow(
      /EXPIRY_REQUIRED/,
    );
    await expect(receive(ids.plain2, ids['PCK-01-01-A-1'], 1)).rejects.toThrow(
      /MIXED_SKU_NOT_ALLOWED/,
    );
    await expect(receive(ids.plain2, ids['PCK-01-01-A-3'], 101)).rejects.toThrow(
      /CAPACITY_EXCEEDED/,
    );
    await ledger.post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: 'IT-FORCE',
      actorUserId: null,
      forceCapacity: { reason: 'capacity_override' },
      lines: [
        {
          skuId: ids.plain2,
          toBinId: ids['PCK-01-01-A-3'],
          toState: 'available',
          qty: 101,
          unitCostPaise: '500',
        },
      ],
    });
    const [bin] = await ds.query(`SELECT status, over_capacity FROM wms.bins WHERE id = $1`, [
      ids['PCK-01-01-A-3'],
    ]);
    expect(bin).toEqual({ status: 'full', over_capacity: true });
    await bins.setBlocked(ctx, ids['PCK-01-01-A-6'], true, { reasonCode: 'maintenance' });
    await expect(receive(ids.plain, ids['PCK-01-01-A-6'], 1)).rejects.toThrow(/BIN_BLOCKED/);
  });

  it('excludes blocked bins and expired batches from sellable stock', async () => {
    const fresh = await commands.createBatch(ctx, {
      skuId: ids.exp,
      batchNo: 'FRESH',
      expiresOn: '2099-01-01',
    });
    const old = await commands.createBatch(ctx, {
      skuId: ids.exp,
      batchNo: 'OLD',
      expiresOn: '2020-01-01',
    });
    await receive(ids.exp, ids['PCK-01-01-A-4'], 10, { batchId: fresh.id });
    await receive(ids.exp, ids['PCK-01-01-A-5'], 7, { batchId: old.id });
    expect(await summary(ids.exp)).toMatchObject({ on_hand: 17, sellable: 10 });
    await bins.setBlocked(ctx, ids['PCK-01-01-A-4'], true, { reasonCode: 'maintenance' });
    expect(await summary(ids.exp)).toMatchObject({ sellable: 0 });
    await bins.setBlocked(ctx, ids['PCK-01-01-A-4'], false, { reasonCode: 'maintenance' });
    expect(await summary(ids.exp)).toMatchObject({ sellable: 10 });
  });

  it('consumes FIFO cost layers oldest first', async () => {
    await receive(ids.plain2, ids['RCV-01-01-A-1'], 10, { unitCostPaise: '100' });
    await receive(ids.plain2, ids['RCV-01-01-A-1'], 10, { unitCostPaise: '300' });
    // 101 @500 (forced earlier) + 10 @100 + 10 @300 on hand; taking 111 uses 101@500 + 10@100
    await ledger.post({
      organisationId: ORG,
      locationId: ids.loc,
      reasonCode: 'transfer_out',
      documentKind: 'stn',
      documentId: 'STN-IT',
      actorUserId: null,
      lines: [
        { skuId: ids.plain2, fromBinId: ids['PCK-01-01-A-3'], fromState: 'available', qty: 101 },
        { skuId: ids.plain2, fromBinId: ids['RCV-01-01-A-1'], fromState: 'available', qty: 10 },
      ],
    });
    const layers = await ds.query(
      `SELECT unit_cost_paise::int AS cost, qty_remaining::float AS q FROM wms.cost_layers WHERE sku_id = $1 ORDER BY received_at`,
      [ids.plain2],
    );
    expect(layers).toEqual([
      { cost: 500, q: 0 },
      { cost: 100, q: 0 },
      { cost: 300, q: 10 },
    ]);
  });

  it('never oversells under concurrent reservations', async () => {
    // plain: 35 in A-1 + 5 in A-2 sellable = 40
    const attempts = Array.from({ length: 30 }, (_, i) =>
      reservations.reserve(ctx, {
        locationId: ids.loc,
        skuId: ids.plain,
        qty: 2,
        ownerKind: 'order_line',
        ownerId: `IT-ORD-${i}`,
      }),
    );
    const results = await Promise.allSettled(attempts);
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    expect(ok).toBe(20);
    results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .forEach((r) => expect(String(r.reason)).toMatch(/INSUFFICIENT_AVAILABLE/));
    expect(await summary(ids.plain)).toMatchObject({ sellable: 40, claimed: 40 });
    // idempotent per owner + SKU
    const again = await reservations.reserve(ctx, {
      locationId: ids.loc,
      skuId: ids.plain,
      qty: 2,
      ownerKind: 'order_line',
      ownerId: 'IT-ORD-0',
    });
    expect(again).toHaveLength(1);
    expect(await summary(ids.plain)).toMatchObject({ claimed: 40 });
    await reservations.releaseOwner(ctx, 'order_line', 'IT-ORD-0', 'cancelled');
    expect(await summary(ids.plain)).toMatchObject({ claimed: 38 });
  });

  it('pins strict-FEFO reservations to the earliest valid batch and releases them', async () => {
    const wh = await ds.query(`SELECT version FROM wms.warehouse_profiles WHERE location_id = $1`, [
      ids.loc,
    ]);
    await ds.query(
      `UPDATE wms.warehouse_profiles SET strict_fefo = true, version = $2 WHERE location_id = $1`,
      [ids.loc, wh[0].version + 1],
    );
    const soon = await commands.createBatch(ctx, {
      skuId: ids.exp,
      batchNo: 'SOON',
      expiresOn: '2098-01-01',
    });
    await receive(ids.exp, ids['PCK-01-01-A-6'], 3, { batchId: soon.id }).catch(() => undefined); // A-6 blocked → rejected
    await bins.setBlocked(ctx, ids['PCK-01-01-A-6'], false, { reasonCode: 'maintenance' });
    await receive(ids.exp, ids['PCK-01-01-A-6'], 3, { batchId: soon.id });
    const rows = await reservations.reserve(ctx, {
      locationId: ids.loc,
      skuId: ids.exp,
      qty: 5,
      ownerKind: 'order_line',
      ownerId: 'IT-FEFO',
    });
    // SOON (2098) first: 3, then FRESH (2099): 2; OLD (expired) never
    expect(rows.map((r) => [r.batchId, r.qty])).toEqual([
      [soon.id, 3],
      [expect.any(String), 2],
    ]);
    expect(await qty('PCK-01-01-A-6', ids.exp, 'reserved')).toBe(3);
    await reservations.releaseOwner(ctx, 'order_line', 'IT-FEFO', 'test');
    expect(await qty('PCK-01-01-A-6', ids.exp, 'reserved')).toBe(0);
    expect(await qty('PCK-01-01-A-6', ids.exp)).toBe(3);
  });

  it('bulk-creates bins with a dry run and reports existing codes', async () => {
    const [zone] = await ds.query(
      `SELECT id FROM wms.zones WHERE location_id = $1 AND code = 'PCK'`,
      [ids.loc],
    );
    const [type] = await ds.query(`SELECT id FROM wms.bin_types WHERE code = 'SHELF'`);
    const req = {
      locationId: ids.loc,
      zoneId: zone.id,
      binTypeId: type.id,
      aisles: { from: 1, to: 1 },
      racks: { from: 1, to: 1 },
      shelves: { from: 'A', to: 'B' },
      bins: { from: 1, to: 6 },
    };
    const dry = await bins.bulkCreate(ctx, { ...req, dryRun: true });
    expect(dry).toMatchObject({ requested: 12, created: 0 });
    expect(dry.skippedExisting).toHaveLength(6);
    const real = await bins.bulkCreate(ctx, req);
    expect(real.created).toBe(6);
    const report = await bins.importCsv(ctx, {
      locationId: ids.loc,
      csv: 'code,zone,bin_type\nPCK-01-01-A-1,PCK,SHELF\nNEW-1,NOPE,SHELF\n',
      dryRun: true,
    });
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => e.field).sort()).toEqual(['code', 'zone']);
  });

  it('leaves every stock invariant intact', async () => {
    expect(await ds.query(`SELECT * FROM wms.check_invariants($1)`, [ORG])).toEqual([]);
  });
});
