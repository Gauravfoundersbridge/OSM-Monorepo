/**
 * P4 inventory operations against a real PostgreSQL (P4-QA-01): holds, adjustments with the
 * Manager / Owner approval chain, moves, min/max replenishment, batch recall (scenario 11)
 * and the expiry sweep. Uses its own throwaway database `wms_it_ops` (dropped and recreated
 * each run); skipped when no database password is configured, like stock-engine.e2e-spec.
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
import { InventoryQueryService } from '../src/inventory/inventory-query.service';
import { LedgerService } from '../src/inventory/ledger/ledger.service';
import { AdjustmentsService } from '../src/inventory/operations/adjustments.service';
import { BatchControlService } from '../src/inventory/operations/batch-control.service';
import { HoldsService } from '../src/inventory/operations/holds.service';
import { MovesService } from '../src/inventory/operations/moves.service';
import { ReplenishmentService } from '../src/inventory/operations/replenishment.service';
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

const DB = 'wms_it_ops';
const ORG = '00000000-0000-4000-8000-00000000b001';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

const USERS = {
  sup: '00000000-0000-4000-8000-0000000000b1',
  mgr: '00000000-0000-4000-8000-0000000000b2',
  mgrLimited: '00000000-0000-4000-8000-0000000000b3',
  owner: '00000000-0000-4000-8000-0000000000b4',
  floor: '00000000-0000-4000-8000-0000000000b5',
};

type Row = { id: string; taskNo: string };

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

suite('inventory operations (PostgreSQL)', () => {
  let ds: DataSource;
  let ledger: LedgerService;
  let holds: HoldsService;
  let adjustments: AdjustmentsService;
  let moves: MovesService;
  let replenishment: ReplenishmentService;
  let batches: BatchControlService;
  let reservations: ReservationsService;
  let close: () => Promise<void>;
  const sys = systemCtx(ORG);
  const sup = actor(USERS.sup, 'supervisor');
  const mgr = actor(USERS.mgr, 'warehouse_manager');
  const mgrLimited = actor(USERS.mgrLimited, 'warehouse_manager');
  const owner = actor(USERS.owner, 'owner');
  const floor = actor(USERS.floor, 'floor');
  const ids: Record<string, string> = {};

  const sellable = async (skuId: string, loc = ids.loc): Promise<number> =>
    (
      await ds.query(
        `SELECT coalesce(sellable_available_qty, 0)::float AS q FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
        [loc, skuId],
      )
    )[0]?.q ?? 0;
  const qty = async (binCode: string, skuId: string, state = 'available'): Promise<number> =>
    (
      await ds.query(
        `SELECT coalesce(sum(i.qty), 0)::float AS q FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
          WHERE b.code = $1 AND i.sku_id = $2 AND i.state = $3`,
        [binCode, skuId, state],
      )
    )[0].q;
  const lastEvent = async (type: string) =>
    (
      await ds.query(
        `SELECT payload FROM wms.outbox_events WHERE event_type = $1 ORDER BY occurred_at DESC, created_at DESC LIMIT 1`,
        [type],
      )
    )[0]?.payload;
  const receive = (
    skuId: string,
    binId: string | null,
    q: number,
    extra: Record<string, unknown> = {},
    locationId = ids.loc,
  ) =>
    ledger.post({
      organisationId: ORG,
      locationId,
      reasonCode: 'opening_balance',
      documentKind: 'stock_import',
      documentId: `IT-${Math.random()}`,
      actorUserId: null,
      lines: [{ skuId, toBinId: binId, toState: 'available', qty: q, ...extra }],
    });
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
          extra: { max: 20 },
        }),
      ],
      providers: [
        AuditService,
        OutboxService,
        LedgerService,
        ReservationsService,
        StockCommandsService,
        InventoryQueryService,
        HoldsService,
        AdjustmentsService,
        MovesService,
        ReplenishmentService,
        BatchControlService,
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
    holds = app.get(HoldsService);
    adjustments = app.get(AdjustmentsService);
    moves = app.get(MovesService);
    replenishment = app.get(ReplenishmentService);
    batches = app.get(BatchControlService);
    reservations = app.get(ReservationsService);

    await ds.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'ITO', 'Ops tenant')`, [
      ORG,
    ]);
    const refs = app.get(ReferenceDataService);
    for (const [kind, code] of [
      ['hold', 'investigation'],
      ['hold', 'recall'],
      ['adjustment', 'count_correction'],
      ['adjustment', 'found_stock'],
      ['damage', 'damaged_in_handling'],
      ['block', 'cycle_count'],
    ] as const)
      await refs.create(sys, ReasonCode, 'reason_code', { kind, code, label: code });

    const wh = app.get(WarehousesService);
    ids.loc = (await wh.create(sys, { code: 'ITO-WH', name: 'Ops WH', kind: 'warehouse' })).id;
    ids.fc = (
      await wh.create(sys, {
        code: 'ITO-FC',
        name: 'Marketplace FC',
        kind: 'owned_not_controlled',
        isSellable: true,
      })
    ).id;
    const zones = app.get(ZonesService);
    const zone = (code: string, kind: 'pick' | 'bulk' | 'quarantine' | 'damaged') =>
      zones.create(sys, { locationId: ids.loc, code, name: code, kind });
    const pick = await zone('PCK', 'pick');
    const bulk = await zone('BLK', 'bulk');
    const qrn = await zone('QRN', 'quarantine');
    const types = app.get(BinTypesService);
    const shelf = await types.create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 1000,
    });
    const bins = app.get(BinsService);
    const make = (zoneId: string, n: number, mixed: boolean) =>
      bins.bulkCreate(sys, {
        locationId: ids.loc,
        zoneId,
        binTypeId: shelf.id,
        aisles: { from: 1, to: 1 },
        racks: { from: 1, to: 1 },
        shelves: { from: 'A', to: 'A' },
        bins: { from: 1, to: n },
        mixedSkuAllowed: mixed,
        mixedBatchAllowed: mixed,
      });
    await make(pick.id, 6, false);
    await make(bulk.id, 3, true);
    await make(qrn.id, 2, true);
    for (const b of await ds.query(`SELECT id, code FROM wms.bins WHERE location_id = $1`, [
      ids.loc,
    ]))
      ids[b.code] = b.id;

    const skus = app.get(SkusService);
    const sku = async (code: string, cost: string, extra: Record<string, unknown> = {}) =>
      (
        await skus.create(sys, {
          code,
          name: code,
          category: 'Test',
          standardCostPaise: cost,
          ...extra,
        })
      ).id;
    ids.plain = await sku('ITO-PLAIN', '1000');
    ids.pricy = await sku('ITO-PRICY', '100000');
    ids.repl = await sku('ITO-REPL', '500');
    ids.exp = await sku('ITO-EXP', '2000', { isBatchTracked: true, isExpiryTracked: true });

    for (const [userId, role, limit] of [
      [USERS.sup, 'supervisor', null],
      [USERS.mgr, 'warehouse_manager', null],
      [USERS.mgrLimited, 'warehouse_manager', '500000'],
      [USERS.owner, 'owner', null],
    ] as const)
      await ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id, approval_limit_paise)
         VALUES ($1, $2, $3, $3, $4, $5, $6)`,
        [ORG, userId, `${role}-${userId.slice(-2)}`, role, ids.loc, limit],
      );
  }, 120_000);

  afterAll(async () => close?.());

  describe('holds (P4-BE-01)', () => {
    it('takes held stock out of sellable at once and restores it on release', async () => {
      await receive(ids.plain, ids['PCK-01-01-A-1'], 40, { unitCostPaise: '1000' });
      await receive(ids.plain, ids['PCK-01-01-A-2'], 10, { unitCostPaise: '1000' });
      expect(await sellable(ids.plain)).toBe(50);

      const bin = await holds.place(sup, {
        locationId: ids.loc,
        scopeKind: 'bin',
        scopeId: ids['PCK-01-01-A-1'],
        reasonCode: 'investigation',
      });
      expect(await sellable(ids.plain)).toBe(10);
      expect(await lastEvent('wms.stock.changed')).toMatchObject({ documentKind: 'hold' });
      // state is unchanged: still 40 available in the bin
      expect(await qty('PCK-01-01-A-1', ids.plain)).toBe(40);
      const [summary] = await ds.query(
        `SELECT held_qty::float AS held FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
        [ids.loc, ids.plain],
      );
      expect(summary.held).toBe(40);

      await expect(
        holds.place(sup, {
          locationId: ids.loc,
          scopeKind: 'bin',
          scopeId: ids['PCK-01-01-A-1'],
          reasonCode: 'investigation',
        }),
      ).rejects.toThrow(/HOLD_EXISTS/);

      const sku = await holds.place(sup, {
        locationId: ids.loc,
        scopeKind: 'sku',
        scopeId: ids.plain,
        reasonCode: 'investigation',
      });
      expect(await sellable(ids.plain)).toBe(0);
      await expect(
        reservations.reserve(sup, {
          locationId: ids.loc,
          skuId: ids.plain,
          qty: 1,
          ownerKind: 'order_line',
          ownerId: 'HOLD-1',
        }),
      ).rejects.toThrow(/INSUFFICIENT_AVAILABLE/);

      const list = await holds.list(sup, { location_id: ids.loc } as never);
      expect(list.meta.total).toBe(2);
      expect((list.data as Row[]).find((h) => h.id === bin.id)).toMatchObject({
        heldQty: 40,
      });

      await holds.release(sup, sku.id, 'cleared');
      await holds.release(sup, bin.id, 'cleared');
      expect(await sellable(ids.plain)).toBe(50);
      await expect(holds.release(sup, bin.id, 'again')).rejects.toThrow(/INVALID_STATUS/);
    });
  });

  describe('adjustments (P4-BE-02, P4-QA-01 approval thresholds)', () => {
    beforeAll(async () => {
      await receive(ids.pricy, ids['PCK-01-01-A-3'], 100, { unitCostPaise: '100000' });
    });

    it('posts a small count adjustment without approval', async () => {
      const draft = await adjustments.create(sup, {
        locationId: ids.loc,
        kind: 'count',
        reasonCode: 'count_correction',
        lines: [{ skuId: ids.plain, binId: ids['PCK-01-01-A-2'], qtyDelta: -4 }],
      });
      const submitted = await adjustments.submit(sup, draft.id);
      expect(submitted).toMatchObject({ status: 'approved', requiredLevel: 'none' });
      const detail = await adjustments.get(sup, draft.id);
      expect(detail.totalValuePaise).toBe('4000');
      await adjustments.post(sup, draft.id);
      expect(await qty('PCK-01-01-A-2', ids.plain)).toBe(6);
      const [row] = await ds.query(
        `SELECT reason_code, document_kind, unit_cost_paise::int AS cost FROM wms.stock_ledger WHERE document_id = $1`,
        [draft.adjustmentNo],
      );
      expect(row).toEqual({ reason_code: 'adjust_count', document_kind: 'adjustment', cost: 1000 });
      expect(await lastEvent('wms.stock.adjusted')).toMatchObject({
        adjustmentNo: draft.adjustmentNo,
        kind: 'count',
      });
      await expect(adjustments.post(sup, draft.id)).rejects.toThrow(/INVALID_STATUS/);
    });

    it('routes above-threshold losses to a Manager, within their limit, never to the submitter', async () => {
      // 6 × ₹1,000 = ₹6,000 > ₹5,000 manager threshold
      const draft = await adjustments.create(sup, {
        locationId: ids.loc,
        kind: 'damage',
        reasonCode: 'damaged_in_handling',
        lines: [{ skuId: ids.pricy, binId: ids['PCK-01-01-A-3'], qtyDelta: -6 }],
      });
      expect(await adjustments.submit(sup, draft.id)).toMatchObject({
        status: 'pending_approval',
        requiredLevel: 'manager',
      });
      await expect(adjustments.post(sup, draft.id)).rejects.toThrow(/waiting for manager/);
      await expect(adjustments.approve(floor, draft.id)).rejects.toThrow(/cannot approve/);
      await expect(adjustments.approve(mgrLimited, draft.id)).rejects.toThrow(
        /APPROVAL_LIMIT_EXCEEDED/,
      );
      const inbox = await adjustments.list(mgr, { inbox: 'true' } as never);
      expect((inbox.data as Row[]).map((a) => a.id)).toContain(draft.id);
      const limitedInbox = await adjustments.list(mgrLimited, { inbox: 'true' } as never);
      expect((limitedInbox.data as Row[]).map((a) => a.id)).not.toContain(draft.id);

      await adjustments.approve(mgr, draft.id, 'checked on camera');
      await adjustments.post(sup, draft.id);
      // damage is a state change in the bin, not a write-off
      expect(await qty('PCK-01-01-A-3', ids.pricy)).toBe(94);
      expect(await qty('PCK-01-01-A-3', ids.pricy, 'damaged')).toBe(6);
      const [approval] = await ds.query(`SELECT status FROM wms.approvals WHERE subject_id = $1`, [
        draft.id,
      ]);
      expect(approval.status).toBe('approved');
    });

    it('needs the Owner above the owner threshold and blocks self-approval', async () => {
      // 60 × ₹1,000 = ₹60,000 > ₹50,000 owner threshold
      const draft = await adjustments.create(mgr, {
        locationId: ids.loc,
        kind: 'count',
        reasonCode: 'count_correction',
        lines: [{ skuId: ids.pricy, binId: ids['PCK-01-01-A-3'], qtyDelta: -60 }],
      });
      expect(await adjustments.submit(mgr, draft.id)).toMatchObject({ requiredLevel: 'owner' });
      await expect(adjustments.approve(mgr, draft.id)).rejects.toThrow(/SELF_APPROVAL/);
      await expect(adjustments.approve(mgrLimited, draft.id)).rejects.toThrow(/Owner/);
      await adjustments.reject(owner, draft.id, 'recount first');
      expect((await adjustments.get(owner, draft.id)).status).toBe('rejected');
      expect(await qty('PCK-01-01-A-3', ids.pricy)).toBe(94);
    });

    it('books found stock with a manager approval above the threshold', async () => {
      const draft = await adjustments.create(sup, {
        locationId: ids.loc,
        kind: 'found',
        reasonCode: 'found_stock',
        lines: [{ skuId: ids.pricy, binId: ids['PCK-01-01-A-3'], qtyDelta: 7 }],
      });
      expect(await adjustments.submit(sup, draft.id)).toMatchObject({ requiredLevel: 'manager' });
      await adjustments.approve(owner, draft.id);
      await adjustments.post(sup, draft.id);
      expect(await qty('PCK-01-01-A-3', ids.pricy)).toBe(101);
      await expect(
        adjustments.create(sup, {
          locationId: ids.loc,
          kind: 'found',
          reasonCode: 'found_stock',
          lines: [{ skuId: ids.pricy, binId: ids['PCK-01-01-A-3'], qtyDelta: -1 }],
        }),
      ).rejects.toThrow(/positive/);
      expect(await invariants()).toEqual([]);
    });
  });

  describe('moves (P4-BE-03)', () => {
    it('plans, executes and announces a bin move', async () => {
      const task = await moves.create(floor, {
        locationId: ids.loc,
        skuId: ids.plain,
        fromBinId: ids['PCK-01-01-A-1'],
        toBinId: ids['PCK-01-01-A-4'],
        qty: 15,
      });
      expect(task.status).toBe('open');
      await moves.execute(floor, task.id, {});
      expect(await qty('PCK-01-01-A-1', ids.plain)).toBe(25);
      expect(await qty('PCK-01-01-A-4', ids.plain)).toBe(15);
      expect(await lastEvent('wms.stock.moved')).toMatchObject({ qty: 15, kind: 'move' });
      await expect(moves.execute(floor, task.id, {})).rejects.toThrow(/INVALID_STATUS/);
      await expect(
        moves.create(floor, {
          locationId: ids.loc,
          skuId: ids.plain,
          fromBinId: ids['PCK-01-01-A-1'],
          toBinId: ids['PCK-01-01-A-4'],
          qty: 1,
          executeNow: true,
        }),
      ).rejects.toThrow(/supervisor/);
      await expect(
        moves.create(sup, {
          locationId: ids.loc,
          skuId: ids.plain,
          fromBinId: ids['PCK-01-01-A-1'],
          toBinId: ids['PCK-01-01-A-4'],
          qty: 500,
        }),
      ).rejects.toThrow(/INSUFFICIENT_AVAILABLE/);
      const direct = await moves.create(sup, {
        locationId: ids.loc,
        skuId: ids.plain,
        fromBinId: ids['PCK-01-01-A-1'],
        toBinId: ids['PCK-01-01-A-4'],
        qty: 5,
        executeNow: true,
      });
      expect(direct).toMatchObject({ status: 'done', movedQty: 5 });
    });
  });

  describe('replenishment (P4-BE-04)', () => {
    it('creates one task per rule below min from bulk, then fills the pick face', async () => {
      await receive(ids.repl, ids['BLK-01-01-A-1'], 100, { unitCostPaise: '500' });
      await receive(ids.repl, ids['PCK-01-01-A-5'], 4, { unitCostPaise: '500' });
      await replenishment.createRule(mgr, {
        locationId: ids.loc,
        binId: ids['PCK-01-01-A-5'],
        skuId: ids.repl,
        minQty: 10,
        maxQty: 50,
      });
      const first = await replenishment.generate(sup, ids.loc);
      expect(first).toMatchObject({ belowMin: 1, tasksCreated: 1, short: [] });
      expect(await replenishment.generate(sup, ids.loc)).toMatchObject({ tasksCreated: 0 });
      const open = await moves.list(sup, {
        location_id: ids.loc,
        kind: 'replenishment',
        state_group: 'open',
      } as never);
      expect(open.data).toHaveLength(1);
      expect(open.data[0]).toMatchObject({ qty: 46, fromBinCode: 'BLK-01-01-A-1' });
      await moves.execute(floor, (open.data as Row[])[0].id, {});
      expect(await qty('PCK-01-01-A-5', ids.repl)).toBe(50);
      const [row] = await ds.query(
        `SELECT reason_code, document_kind FROM wms.stock_ledger WHERE document_id = $1`,
        [(open.data as Row[])[0].taskNo],
      );
      expect(row).toEqual({ reason_code: 'replenish', document_kind: 'replenishment_task' });
    });
  });

  describe('batch control (P4-BE-05, scenario 11 recall)', () => {
    it('recall blocks the batch everywhere, quarantines in-bin stock and drafts a write-off', async () => {
      const commands = new StockCommandsService(ds, ledger, new AuditService());
      const b1 = await commands.createBatch(sys, {
        skuId: ids.exp,
        batchNo: 'R-001',
        expiresOn: '2030-01-01',
        unitCostPaise: '2000',
      });
      await receive(ids.exp, ids['PCK-01-01-A-6'], 20, { batchId: b1.id });
      await receive(ids.exp, null, 30, { batchId: b1.id }, ids.fc);
      expect(await sellable(ids.exp)).toBe(20);
      expect(await sellable(ids.exp, ids.fc)).toBe(30);

      const result = await batches.act(owner, b1.id, {
        action: 'recall',
        reasonCode: 'recall',
        note: 'supplier recall',
      });
      expect(result).toMatchObject({ status: 'recalled', locations: 2 });
      expect(result.sweep).toMatchObject({ drafts: 1, moveTasks: 1, skipped: [] });
      expect(await sellable(ids.exp)).toBe(0);
      expect(await sellable(ids.exp, ids.fc)).toBe(0);
      expect(await lastEvent('wms.batch.recalled')).toMatchObject({ batchNo: 'R-001' });

      // idempotent: a second sweep adds nothing
      expect(await batches.sweep(ORG, [b1.id])).toMatchObject({ drafts: 0, moveTasks: 0 });

      const [task] = (await moves.list(sup, { location_id: ids.loc, sku_id: ids.exp } as never))
        .data as Row[];
      expect(task).toMatchObject({ source: 'quarantine', toBinCode: 'QRN-01-01-A-1', qty: 20 });
      await moves.execute(floor, task.id, {});

      const [draft] = await ds.query(
        `SELECT id, kind, status FROM wms.adjustments WHERE source_kind = 'batch_sweep' AND source_id = $1`,
        [b1.id],
      );
      expect(draft).toMatchObject({ kind: 'scrap', status: 'draft' });
      await adjustments.submit(mgr, draft.id); // 20 × ₹20 = ₹400: within threshold
      await adjustments.post(mgr, draft.id);
      expect(await qty('QRN-01-01-A-1', ids.exp)).toBe(0);
      const [scrap] = await ds.query(
        `SELECT coalesce(sum(qty), 0)::float AS q FROM wms.inventory_items WHERE batch_id = $1 AND state = 'scrapped'`,
        [b1.id],
      );
      expect(scrap.q).toBe(20);

      await batches.act(owner, b1.id, { action: 'unblock', reasonCode: 'recall' });
      expect(await sellable(ids.exp, ids.fc)).toBe(30);
      expect(await invariants()).toEqual([]);
    });

    it('sweeps expired batches once', async () => {
      const commands = new StockCommandsService(ds, ledger, new AuditService());
      const old = await commands.createBatch(sys, {
        skuId: ids.exp,
        batchNo: 'E-001',
        expiresOn: '2020-01-01',
        unitCostPaise: '2000',
      });
      await receive(ids.exp, ids['QRN-01-01-A-2'], 5, { batchId: old.id });
      const first = await batches.sweep(ORG);
      expect(first.expired).toBeGreaterThanOrEqual(1);
      expect(first.drafts).toBeGreaterThanOrEqual(1);
      const [batch] = await ds.query(`SELECT status FROM wms.batches WHERE id = $1`, [old.id]);
      expect(batch.status).toBe('expired');
      expect(await batches.sweep(ORG)).toMatchObject({ expired: 0, drafts: 0 });
      await expect(
        batches.act(owner, old.id, { action: 'unblock', reasonCode: 'recall' }),
      ).rejects.toThrow(/INVALID_STATUS/);
    });
  });

  it('keeps every stock invariant after all P4 operations', async () => {
    expect(await invariants()).toEqual([]);
    const byBin = await app().stockByBin(sup, { location_id: ids.loc } as never);
    expect(byBin.meta.total).toBeGreaterThan(0);
  });

  const app = () => new InventoryQueryService(ds);
});
