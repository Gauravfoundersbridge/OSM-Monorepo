/**
 * P6-QA-01: a simulated handheld against real PostgreSQL and HTTP. Covers P6-BE-03..06:
 * bootstrap, task queues, claims (first claim wins), heartbeat, offline sync (idempotent
 * replay, per-event results, receipts started offline, 20-minute-old events, over-capacity
 * put-away accepted with a warning), barcode lookup (GS1, EAN, bin, label) and label printing.
 * Uses its own throwaway database `wms_it_floor_work`; skipped without a database password.
 */
import { Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AccessModule } from '../src/access/access.module';
import { WmsAccessGuard } from '../src/access/wms-access.guard';
import { AuditService } from '../src/audit/audit.service';
import { SkusService } from '../src/catalogue/skus/skus';
import { ServiceAuthGuard } from '../src/clients/service-auth.guard';
import { AuthClient } from '../src/clients/service-clients';
import { systemCtx } from '../src/common/request-context';
import { WMS_ENTITIES } from '../src/database/entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../src/database/migrations';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';
import { FloorModule } from '../src/floor/floor.module';
import { GrnsService } from '../src/inbound/grns.service';
import { FILE_STORE } from '../src/files/file-store';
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

const DB = 'wms_it_floor_work';
const ORG = '00000000-0000-4000-8000-00000000fa01';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

const U = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  picker: '00000000-0000-4000-8000-0000000000a2',
  picker2: '00000000-0000-4000-8000-0000000000a3',
};
const GTIN = '4006381333931';

@Global()
@Module({
  providers: [
    AuditService,
    OutboxService,
    // FloorModule reaches InboundModule (floor sync); photos are not used here.
    { provide: FILE_STORE, useValue: {} },
    {
      provide: AuthClient,
      useValue: {
        verify: async () => {
          throw new Error('AuthClient.verify must not be called');
        },
      },
    },
  ],
  exports: [AuditService, OutboxService, AuthClient, FILE_STORE],
})
class TestSharedModule {}

suite('floor work: simulated handheld (PostgreSQL + HTTP)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const asAdmin = (r: request.Test) => r.set('x-organisation-id', ORG).set('x-wms-user', 'admin');
  let deviceA = '';
  let sessionA = '';
  let deviceB = '';
  let sessionB = '';
  const floorA = (r: request.Test) =>
    r.set('x-floor-device', deviceA).set('x-floor-session', sessionA);
  const floorB = (r: request.Test) =>
    r.set('x-floor-device', deviceB).set('x-floor-session', sessionB);
  let seq = 0;
  const cid = (tag: string) =>
    `${tag}-${Date.now().toString(36)}-${(seq++).toString().padStart(4, '0')}`;

  const enrol = async (label: string) => {
    const created = await asAdmin(http().post('/wms/devices'))
      .send({ locationId: ids.loc, label })
      .expect(201);
    const reg = await http()
      .post('/floor/devices/register')
      .send({ code: created.body.registrationCode, os: 'Android 13', model: 'TC52' })
      .expect(200);
    return { id: created.body.deviceId as string, token: reg.body.deviceToken as string };
  };
  const signIn = async (token: string, employeeCode: string, pin: string) =>
    (
      await http()
        .post('/floor/login')
        .set('x-floor-device', token)
        .send({ employeeCode, pin })
        .expect(200)
    ).body.sessionToken as string;

  beforeAll(async () => {
    const admin = new DataSource({ ...pg, database: process.env.POSTGRES_DATABASE ?? 'oms' });
    await admin.initialize();
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.destroy();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ app: { authDisabled: true } })],
        }),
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
        TestSharedModule,
        AccessModule,
        FloorModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ServiceAuthGuard },
        { provide: APP_GUARD, useClass: WmsAccessGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter('warehouse-management-service'));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    ds = app.get(DataSource);
    const sys = systemCtx(ORG);

    await ds.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'FWK', 'Floor work')`, [
      ORG,
    ]);
    await app.get(ReferenceDataService).create(sys, ReasonCode, 'reason_code', {
      kind: 'override',
      code: 'bin_full',
      label: 'Bin full',
      requiresPhoto: false,
    });
    ids.loc = (
      await app
        .get(WarehousesService)
        .create(sys, { code: 'FWK-WH', name: 'Floor WH', kind: 'warehouse' })
    ).id;
    const zones = app.get(ZonesService);
    const rcv = await zones.create(sys, {
      locationId: ids.loc,
      code: 'RCV',
      name: 'RCV',
      kind: 'receiving',
    });
    const pck = await zones.create(sys, {
      locationId: ids.loc,
      code: 'PCK',
      name: 'PCK',
      kind: 'pick',
    });
    const types = app.get(BinTypesService);
    const floorType = await types.create(sys, {
      code: 'FLOOR',
      name: 'Floor',
      kind: 'floor',
      capacityMeasure: 'units',
      defaultCapacityUnits: 100000,
    });
    const shelf = await types.create(sys, {
      code: 'SHELF',
      name: 'Shelf',
      kind: 'shelf',
      capacityMeasure: 'units',
      defaultCapacityUnits: 30,
    });
    const bins = app.get(BinsService);
    const make = (zoneId: string, binTypeId: string, n: number) =>
      bins.bulkCreate(sys, {
        locationId: ids.loc,
        zoneId,
        binTypeId,
        aisles: { from: 1, to: 1 },
        racks: { from: 1, to: 1 },
        shelves: { from: 'A', to: 'A' },
        bins: { from: 1, to: n },
        mixedSkuAllowed: true,
        mixedBatchAllowed: true,
      });
    await make(rcv.id, floorType.id, 1);
    await make(pck.id, shelf.id, 3);
    for (const b of await ds.query(`SELECT id, code FROM wms.bins WHERE location_id = $1`, [
      ids.loc,
    ]))
      ids[b.code] = b.id;
    ids.sku = (
      await app.get(SkusService).create(sys, {
        code: 'FWK-01',
        name: 'Floor SKU',
        category: 'Test',
        standardCostPaise: '1500',
        weightG: 100,
        barcodes: [{ barcode: GTIN, kind: 'unit', qtyPer: 1 }],
      } as never)
    ).id;

    const scope = (userId: string, code: string, role: string, locationId: string | null) =>
      ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [ORG, userId, code, role, locationId],
      );
    await scope(U.admin, 'admin', 'admin', null);
    await scope(U.picker, 'pick.a', 'floor', ids.loc);
    await scope(U.picker2, 'pick.b', 'floor', ids.loc);
    for (const [userId, pin] of [
      [U.picker, '4821'],
      [U.picker2, '6142'],
    ])
      await asAdmin(http().post(`/wms/floor-users/${userId}/pin`))
        .send({ pin })
        .expect(201);

    const a = await enrol('HH-A');
    const b = await enrol('HH-B');
    deviceA = a.token;
    deviceB = b.token;
    ids.deviceA = a.id;
    sessionA = await signIn(deviceA, 'pick.a', '4821');
    sessionB = await signIn(deviceB, 'pick.b', '6142');
  }, 180_000);

  afterAll(async () => app?.close());

  it('bootstraps the warehouse, user, policy, masters and tasks; masters are incremental', async () => {
    const res = await floorA(http().get('/floor/bootstrap')).expect(200);
    expect(res.body.location.code).toBe('FWK-WH');
    expect(res.body.policy.maxSyncBatch).toBe(200);
    expect(res.body.masters.full).toBe(true);
    expect(res.body.masters.skus).toEqual([
      expect.objectContaining({
        code: 'FWK-01',
        barcodes: [{ barcode: GTIN, kind: 'unit', qtyPer: 1 }],
      }),
    ]);
    expect(res.body.masters.bins.map((b: { code: string }) => b.code)).toHaveLength(4);
    expect(JSON.stringify(res.body)).not.toMatch(/cost|paise/i);
    const later = await floorA(
      http().get('/floor/bootstrap').query({ since: res.body.serverTime }),
    ).expect(200);
    expect(later.body.masters).toMatchObject({ full: false, skus: [], bins: [] });
    await floorA(http().get('/floor/bootstrap').query({ location_id: ORG })).expect(403);
    // Signed-out devices cannot read work.
    await http().get('/floor/tasks').set('x-floor-device', deviceA).expect(401);
  });

  it('looks up GS1, EAN-13, bins and unknown codes, without valuation', async () => {
    const gs1 = await floorA(
      http()
        .get('/floor/lookup')
        .query({ code: `(01)0${GTIN}(17)270630(10)B1` }),
    ).expect(200);
    expect(gs1.body).toMatchObject({
      kind: 'sku',
      sku: { code: 'FWK-01', barcodeKind: 'unit' },
      scan: { symbology: 'gs1', gs1: { batch: 'B1', expiry: '2027-06-30' } },
    });
    expect(
      (await floorA(http().get('/floor/lookup').query({ code: GTIN })).expect(200)).body.kind,
    ).toBe('sku');
    const bin = await floorA(http().get('/floor/lookup').query({ code: 'pck-01-01-a-1' })).expect(
      200,
    );
    expect(bin.body).toMatchObject({ kind: 'bin', bin: { zone: 'PCK' } });
    expect(
      (await floorA(http().get('/floor/lookup').query({ code: 'NOPE' })).expect(200)).body.kind,
    ).toBe('unknown');
    expect(JSON.stringify(gs1.body)).not.toMatch(/cost|paise/i);
  });

  let grnId = '';
  it('syncs an offline receipt once: start → lines → finish by client ids; replays are duplicates', async () => {
    const twentyMinAgo = (s: number) => new Date(Date.now() - 20 * 60_000 + s * 1000).toISOString();
    const start = cid('rs');
    const events = [
      { clientEventId: start, kind: 'receive.start', occurredAt: twentyMinAgo(0), payload: {} },
      {
        clientEventId: cid('rl'),
        kind: 'receive.line',
        occurredAt: twentyMinAgo(1),
        payload: { grnClientEventId: start, barcode: GTIN, qty: 6 },
      },
      {
        clientEventId: cid('rf'),
        kind: 'receive.finish',
        occurredAt: twentyMinAgo(2),
        payload: { grnClientEventId: start },
      },
      { clientEventId: cid('mv'), kind: 'move', occurredAt: twentyMinAgo(3), payload: { qty: 1 } },
      {
        clientEventId: cid('qc'),
        kind: 'qc.result',
        occurredAt: twentyMinAgo(4),
        payload: { grnLineId: ORG, acceptedQty: 1, rejectedQty: 0 },
      },
    ];
    const first = await floorA(http().post('/floor/sync')).send({ events }).expect(200);
    expect(first.body.results.map((r: { result: string }) => r.result)).toEqual([
      'applied',
      'applied',
      'applied',
      'rejected',
      'rejected',
    ]);
    expect(first.body.results[3].error).toMatch(/fromBinId|skuId|toBinId/);
    expect(first.body.results[4].error).toMatch(/cannot send qc.result/);
    grnId = first.body.results[0].response.id;

    const ledgerBefore = (await ds.query(`SELECT count(*)::int n FROM wms.stock_ledger`))[0].n;
    const replay = await floorA(http().post('/floor/sync')).send({ events }).expect(200);
    expect(replay.body.results.every((r: { result: string }) => r.result === 'duplicate')).toBe(
      true,
    );
    expect(replay.body.results[0].response.firstResult).toBe('applied');
    expect(replay.body.results[3].response.firstResult).toBe('rejected');
    expect((await ds.query(`SELECT count(*)::int n FROM wms.stock_ledger`))[0].n).toBe(
      ledgerBefore,
    );
    expect(
      (await ds.query(`SELECT count(*)::int n FROM wms.grn_lines WHERE grn_id = $1`, [grnId]))[0].n,
    ).toBe(1);
    const device = await ds.query(`SELECT last_sync_at FROM wms.floor_devices WHERE id = $1`, [
      ids.deviceA,
    ]);
    expect(device[0].last_sync_at).not.toBeNull();
    await floorA(http().post('/floor/sync'))
      .send({ events: Array.from({ length: 201 }, () => events[0]) })
      .expect(400);
  });

  let taskId = '';
  it('lists put-away tasks; the first claim wins; release hands it back', async () => {
    const [{ status }] = await ds.query(`SELECT status FROM wms.grns WHERE id = $1`, [grnId]);
    if (!(await ds.query(`SELECT 1 FROM wms.putaway_tasks WHERE grn_id = $1`, [grnId])).length)
      await app.get(GrnsService).post(systemCtx(ORG), grnId);
    expect(status).not.toBe('open');
    const tasks = await floorA(http().get('/floor/tasks')).expect(200);
    const task = tasks.body.find((t: { kind: string }) => t.kind === 'putaway');
    expect(task).toMatchObject({ open: true, qty: 6, claimedBy: null });
    taskId = task.id;

    const claims = await Promise.all([
      floorA(http().post('/floor/claim')).send({ taskKind: 'putaway', taskId }),
      floorB(http().post('/floor/claim')).send({ taskKind: 'putaway', taskId }),
    ]);
    const codes = claims.map((c) => c.status).sort();
    expect(codes).toEqual([200, 409]);
    const winner = claims.find((c) => c.status === 200)!;
    const loserIsA = claims[0].status === 409;
    expect(winner.body.claimed).toBe(true);
    // Hand the task to A for the rest of the test.
    if (loserIsA) {
      await floorB(http().post('/floor/release')).send({ taskKind: 'putaway', taskId }).expect(200);
      await floorA(http().post('/floor/claim')).send({ taskKind: 'putaway', taskId }).expect(200);
    }
    await floorA(http().post('/floor/claim')).send({ taskKind: 'putaway', taskId }).expect(200); // idempotent
    const seenByB = (await floorB(http().get('/floor/tasks')).expect(200)).body.find(
      (t: { id: string }) => t.id === taskId,
    );
    expect(seenByB?.claimedBy?.mine ?? false).toBe(false);
  });

  it('accepts an offline put-away into a bin that filled up meanwhile, with a warning', async () => {
    const [t] = await ds.query(`SELECT suggested_bin_id FROM wms.putaway_tasks WHERE id = $1`, [
      taskId,
    ]);
    const toBinId = t.suggested_bin_id ?? ids['PCK-01-01-A-1'];
    await ds.query(`UPDATE wms.bins SET capacity_units = 2 WHERE id = $1`, [toBinId]);
    const event = {
      clientEventId: cid('pa'),
      kind: 'putaway.complete',
      occurredAt: new Date().toISOString(),
      taskKind: 'putaway',
      taskId,
      payload: {
        lines: [
          {
            toBinId,
            qty: 6,
            ...(t.suggested_bin_id ? {} : { overrideReason: 'bin_full' }),
          },
        ],
      },
    };
    const since = new Date(Date.now() - 1000).toISOString();
    const res = await floorA(http().post('/floor/sync'))
      .send({ events: [event], since })
      .expect(200);
    expect(res.body.results[0]).toMatchObject({
      result: 'applied',
      warning: expect.stringMatching(/^BIN_OVER_CAPACITY/),
    });
    expect(res.body.tasks.find((x: { id: string }) => x.id === taskId)).toMatchObject({
      open: false,
    });
    const [claim] = await ds.query(
      `SELECT released_at, release_reason FROM wms.floor_task_claims WHERE task_id = $1 ORDER BY claimed_at DESC LIMIT 1`,
      [taskId],
    );
    expect(claim).toMatchObject({ release_reason: 'done' });
    const [bin] = await ds.query(`SELECT over_capacity FROM wms.bins WHERE id = $1`, [toBinId]);
    expect(bin.over_capacity).toBe(true);
  });

  it('records heartbeats and prints labels as ZPL or PDF', async () => {
    await http()
      .post('/floor/heartbeat')
      .set('x-floor-device', deviceA)
      .send({ batteryPct: 64, pendingEvents: 3, appVersion: '0.6.0' })
      .expect(200);
    const [d] = await ds.query(
      `SELECT battery_pct, pending_events, app_version FROM wms.floor_devices WHERE id = $1`,
      [ids.deviceA],
    );
    expect(d).toEqual({ battery_pct: 64, pending_events: 3, app_version: '0.6.0' });

    const zpl = await floorA(http().post('/floor/print'))
      .send({ kind: 'bin', codes: ['PCK-01-01-A-1', 'pck-01-01-a-2'] })
      .expect(200);
    expect(zpl.body.format).toBe('zpl');
    expect(zpl.body.zpl.match(/\^XA/g)).toHaveLength(2);
    const pdf = await floorA(http().post('/floor/print'))
      .send({ kind: 'sku', codes: ['FWK-01'], format: 'pdf', copies: 2 })
      .expect(200);
    expect(Buffer.from(pdf.body.base64, 'base64').toString('latin1')).toMatch(
      /^%PDF-1\.4[\s\S]*\/Count 2/,
    );
    await floorA(http().post('/floor/print'))
      .send({ kind: 'bin', codes: ['NOPE-1'] })
      .expect(404);
    // The web gets the same lookup and labels.
    const web = await asAdmin(
      http().get('/wms/lookup').query({ location_id: ids.loc, code: GTIN }),
    ).expect(200);
    expect(web.body.kind).toBe('sku');
  });
});
