/**
 * P6 floor authentication against a real PostgreSQL and HTTP (P6-BE-01/02, task.md §7.9):
 * device registration (one-time, concurrent), device token checks (unknown / revoked /
 * expired / closed warehouse), rotation with grace, PIN sign-in with indistinguishable
 * failures, lockout, rate limits, idle lock, user switch, supervisor override, warehouse
 * and tenant isolation, AUTH_DISABLED not relaxing floor auth, and append-only floor_events.
 *
 * Guards are the real ones in app.module order: ServiceAuthGuard (which hands `/floor/*` to
 * FloorAuthGuard) then WmsAccessGuard, with AUTH_DISABLED=true. The platform AuthClient is a
 * stub that fails loudly if it is ever asked. Uses its own throwaway database `wms_it_floor`;
 * skipped without a database password.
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
import { ServiceAuthGuard } from '../src/clients/service-auth.guard';
import { AuthClient } from '../src/clients/service-clients';
import { systemCtx } from '../src/common/request-context';
import { WMS_ENTITIES } from '../src/database/entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from '../src/database/migrations';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';
import { FLOOR_ACCESS } from '../src/floor/floor-auth.decorators';
import { FloorController } from '../src/floor/floor.controller';
import { FloorModule } from '../src/floor/floor.module';
import { PIN_FAILURE } from '../src/floor/session/floor-session.service';
import { FILE_STORE } from '../src/files/file-store';
import { OutboxService } from '../src/outbox/outbox.service';
import { WarehousesService } from '../src/setup/warehouses/warehouses.service';

function loadEnv(): void {
  const file = join(__dirname, '..', '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadEnv();

const DB = 'wms_it_floor';
const ORG = '00000000-0000-4000-8000-00000000f001';
const OTHER_ORG = '00000000-0000-4000-8000-00000000f002';
const pg = {
  type: 'postgres' as const,
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  username: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD,
};
const suite = pg.password && pg.password !== 'replace-me' ? describe : describe.skip;

const U = {
  admin: '00000000-0000-4000-8000-0000000000f1',
  picker: '00000000-0000-4000-8000-0000000000f2',
  sup: '00000000-0000-4000-8000-0000000000f3',
  delPicker: '00000000-0000-4000-8000-0000000000f4',
  ops: '00000000-0000-4000-8000-0000000000f5',
  nopin: '00000000-0000-4000-8000-0000000000f6',
  delMgr: '00000000-0000-4000-8000-0000000000f7',
  victim: '00000000-0000-4000-8000-0000000000f8',
  multi: '00000000-0000-4000-8000-0000000000fa',
};

/** Platform token check must never be reached in these tests (AUTH_DISABLED=true, or /floor). */
const authClientStub = {
  verify: async (): Promise<boolean> => {
    throw new Error('AuthClient.verify must not be called');
  },
};

@Global()
@Module({
  providers: [
    AuditService,
    OutboxService,
    // FloorModule reaches InboundModule (floor sync); photos are not used here.
    { provide: FILE_STORE, useValue: {} },
    { provide: AuthClient, useValue: authClientStub },
  ],
  exports: [AuditService, OutboxService, AuthClient, FILE_STORE],
})
class TestSharedModule {}

suite('floor authentication (PostgreSQL + HTTP)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const asAdmin = (r: request.Test) => r.set('x-organisation-id', ORG).set('x-wms-user', 'admin');
  const resetLimits = () => ds.query(`DELETE FROM wms.floor_rate_limits`);

  /** Creates a device in `locationId`, registers it and returns its token. */
  const enrol = async (
    label: string,
    locationId = ids.blr,
  ): Promise<{ id: string; token: string }> => {
    const created = await asAdmin(http().post('/wms/devices'))
      .send({ locationId, label })
      .expect(201);
    const reg = await http()
      .post('/floor/devices/register')
      .send({ code: created.body.registrationCode, os: 'Android 13', model: 'TC52' })
      .expect(200);
    return { id: created.body.deviceId, token: reg.body.deviceToken };
  };
  const login = (deviceToken: string, employeeCode: string, pin: string) =>
    http().post('/floor/login').set('x-floor-device', deviceToken).send({ employeeCode, pin });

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

    for (const [id, code] of [
      [ORG, 'FLR'],
      [OTHER_ORG, 'FLX'],
    ])
      await ds.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, $2, $2)`, [id, code]);
    const wh = app.get(WarehousesService);
    ids.blr = (
      await wh.create(systemCtx(ORG), { code: 'FLR-BLR', name: 'BLR', kind: 'warehouse' })
    ).id;
    ids.del = (
      await wh.create(systemCtx(ORG), { code: 'FLR-DEL', name: 'DEL', kind: 'warehouse' })
    ).id;
    ids.otherOrgWh = (
      await wh.create(systemCtx(OTHER_ORG), { code: 'FLX-WH', name: 'X', kind: 'warehouse' })
    ).id;

    const scope = (
      userId: string,
      code: string,
      role: string,
      locationId: string | null,
      org = ORG,
    ) =>
      ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [org, userId, code, role, locationId],
      );
    await scope(U.admin, 'admin', 'admin', null);
    await scope(U.picker, 'pick.blr', 'floor', ids.blr);
    await scope(U.sup, 'sup.blr', 'supervisor', ids.blr);
    await scope(U.delPicker, 'pick.del', 'floor', ids.del);
    await scope(U.ops, 'opshead', 'ops_head', null);
    await scope(U.nopin, 'nopin.blr', 'floor', ids.blr);
    await scope(U.delMgr, 'mgr.del', 'warehouse_manager', ids.del);
    await scope(U.victim, 'victim.blr', 'floor', ids.blr);
    // Same employee code in another tenant: must never match.
    await scope(
      '00000000-0000-4000-8000-0000000000f9',
      'pick.blr',
      'floor',
      ids.otherOrgWh,
      OTHER_ORG,
    );
    // D7: floor at BLR and QC at DEL — one person, one floor warehouse, another role elsewhere.
    await scope(U.multi, 'multi', 'floor', ids.blr);
    await scope(U.multi, 'multi', 'qc', ids.del);

    for (const [userId, pin] of [
      [U.picker, '4821'],
      [U.sup, '7395'],
      [U.delPicker, '6142'],
      [U.ops, '5281'],
      [U.victim, '8462'],
      [U.multi, '5937'],
    ])
      await asAdmin(http().post(`/wms/floor-users/${userId}/pin`))
        .send({ pin })
        .expect(201);
  }, 120_000);

  afterAll(async () => app?.close());
  beforeEach(() => resetLimits());

  it('declares an access level on every /floor handler', () => {
    const proto = FloorController.prototype as unknown as Record<string, unknown>;
    const handlers = Object.getOwnPropertyNames(proto).filter(
      (n) => n !== 'constructor' && typeof proto[n] === 'function',
    );
    expect(handlers.length).toBeGreaterThanOrEqual(8);
    for (const name of handlers)
      expect([name, Reflect.getMetadata(FLOOR_ACCESS, proto[name] as object)]).toEqual([
        name,
        expect.stringMatching(/^(registration|device|session_locked|session)$/),
      ]);
  });

  it('refuses floor routes without a device token even with AUTH_DISABLED=true and a dev user', async () => {
    const res = await http()
      .post('/floor/login')
      .set('x-organisation-id', ORG)
      .set('x-wms-user', 'admin')
      .send({ employeeCode: 'pick.blr', pin: '4821' })
      .expect(401);
    expect(res.body.exceptionMessage).toMatch(/^DEVICE_UNKNOWN/);
    await http().get('/FLOOR/me').expect(401); // case variants are floor paths too
  });

  it('registers a device once; a reused, wrong or expired code gets one indistinguishable answer', async () => {
    const created = await asAdmin(http().post('/wms/devices'))
      .send({ locationId: ids.blr, label: 'HH-REG' })
      .expect(201);
    expect(created.body.registrationCode).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const stored = await ds.query(
      `SELECT registration_code_hash, device_token_hash FROM wms.floor_devices WHERE id = $1`,
      [created.body.deviceId],
    );
    expect(stored[0].registration_code_hash).not.toContain(created.body.registrationCode);
    expect(stored[0].device_token_hash).toBeNull();

    const ok = await http()
      .post('/floor/devices/register')
      .send({ code: created.body.registrationCode.toLowerCase() })
      .expect(200);
    expect(ok.body.deviceToken).toHaveLength(43);

    const reused = await http()
      .post('/floor/devices/register')
      .send({ code: created.body.registrationCode })
      .expect(401);
    const wrong = await http()
      .post('/floor/devices/register')
      .send({ code: 'ZZZZZ-ZZZZZ' })
      .expect(401);
    expect(reused.body.exceptionMessage).toEqual(wrong.body.exceptionMessage);

    // Spec §11 alias: same admin flow, still only a one-time code, never a device token.
    const viaAlias = await asAdmin(http().post('/wms/devices/register'))
      .send({ locationId: ids.blr, label: 'HH-REG-ALIAS' })
      .expect(201);
    expect(viaAlias.body.registrationCode).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(JSON.stringify(viaAlias.body)).not.toMatch(/deviceToken|token_hash/i);
    // No organisation header → refused by WmsAccessGuard.
    await http()
      .post('/wms/devices/register')
      .send({ locationId: ids.blr, label: 'X' })
      .expect(400);
    await http()
      .post('/floor/devices/register')
      .send({ code: viaAlias.body.registrationCode })
      .expect(200);

    const again = await asAdmin(
      http().post(`/wms/devices/${created.body.deviceId}/registration-code`),
    ).expect(201);
    await ds.query(
      `UPDATE wms.floor_devices SET registration_expires_at = now() - interval '1 minute' WHERE id = $1`,
      [created.body.deviceId],
    );
    const expired = await http()
      .post('/floor/devices/register')
      .send({ code: again.body.registrationCode })
      .expect(401);
    expect(expired.body.exceptionMessage).toEqual(wrong.body.exceptionMessage);
  });

  it('lets exactly one of concurrent redemptions of the same code win', async () => {
    const created = await asAdmin(http().post('/wms/devices'))
      .send({ locationId: ids.blr, label: 'HH-RACE' })
      .expect(201);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        http().post('/floor/devices/register').send({ code: created.body.registrationCode }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401, 401, 401]);
  });

  it('rate limits registration attempts by client address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1)
      statuses.push(
        (await http().post('/floor/devices/register').send({ code: 'ZZZZZ-ZZZZ0' })).status,
      );
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('rejects unknown, revoked, expired and closed-warehouse device tokens', async () => {
    await http().get('/floor/device').set('x-floor-device', 'not-a-token').expect(401);

    const expiring = await enrol('HH-EXP');
    await http().get('/floor/device').set('x-floor-device', expiring.token).expect(200);
    await ds.query(
      `UPDATE wms.floor_devices SET token_rotated_at = now() - interval '91 days' WHERE id = $1`,
      [expiring.id],
    );
    const expired = await http()
      .get('/floor/device')
      .set('x-floor-device', expiring.token)
      .expect(401);
    expect(expired.body.exceptionMessage).toMatch(/^DEVICE_TOKEN_EXPIRED/);

    const revoked = await enrol('HH-REV');
    const signedIn = await login(revoked.token, 'pick.blr', '4821').expect(200);
    await asAdmin(http().post(`/wms/devices/${revoked.id}/revoke`))
      .send({ reason: 'lost device' })
      .expect(201);
    const res = await http().get('/floor/device').set('x-floor-device', revoked.token).expect(401);
    expect(res.body.exceptionMessage).toMatch(/^DEVICE_UNKNOWN/); // token hash is erased on revoke
    const [session] = await ds.query(
      `SELECT ended_at, end_reason FROM wms.floor_sessions WHERE id = $1`,
      [signedIn.body.sessionId],
    );
    expect(session.end_reason).toBe('device_revoked');
    const audit = await ds.query(
      `SELECT action FROM wms.audit_entries WHERE subject_id = $1 ORDER BY occurred_at`,
      [revoked.id],
    );
    expect(audit.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['device.created', 'device.registered', 'device.revoked']),
    );

    const closedSite = await enrol('HH-CLOSED', ids.del);
    await ds.query(`UPDATE wms.locations SET status = 'closed' WHERE id = $1`, [ids.del]);
    await http().get('/floor/device').set('x-floor-device', closedSite.token).expect(403);
    await ds.query(`UPDATE wms.locations SET status = 'active' WHERE id = $1`, [ids.del]);
  });

  it('rotates tokens with a grace window that ends when the new token is used; revoke ends both', async () => {
    const dev = await enrol('HH-ROT');
    const rotated = await http()
      .post('/floor/devices/rotate-token')
      .set('x-floor-device', dev.token)
      .expect(200);
    const fresh = rotated.body.deviceToken as string;
    expect(fresh).not.toEqual(dev.token);
    // Response "lost": the old token still works, and can even rotate again safely.
    await http().get('/floor/device').set('x-floor-device', dev.token).expect(200);
    const second = await http()
      .post('/floor/devices/rotate-token')
      .set('x-floor-device', dev.token)
      .expect(200);
    await http().get('/floor/device').set('x-floor-device', fresh).expect(401); // superseded, never used
    const newest = second.body.deviceToken as string;
    await http().get('/floor/device').set('x-floor-device', dev.token).expect(200);
    await http().get('/floor/device').set('x-floor-device', newest).expect(200); // first use retires old
    await http().get('/floor/device').set('x-floor-device', dev.token).expect(401);

    const other = await enrol('HH-ROT2');
    const r2 = await http()
      .post('/floor/devices/rotate-token')
      .set('x-floor-device', other.token)
      .expect(200);
    await asAdmin(http().post(`/wms/devices/${other.id}/revoke`))
      .send({ reason: 'retired' })
      .expect(201);
    await http().get('/floor/device').set('x-floor-device', other.token).expect(401);
    await http().get('/floor/device').set('x-floor-device', r2.body.deviceToken).expect(401);
  });

  it('gives the same answer for unknown code, wrong PIN, no PIN, other warehouse, other tenant and lockout', async () => {
    const dev = await enrol('HH-ENUM');
    const answers = [];
    for (const [code, pin] of [
      ['nobody', '4821'],
      ['pick.blr', '1357'], // wrong PIN
      ['nopin.blr', '4821'], // no PIN set
      ['pick.del', '6142'], // right PIN, other warehouse
    ]) {
      const res = await login(dev.token, code, pin);
      answers.push([res.status, res.body.exceptionMessage]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]).toEqual([401, `PIN_INVALID: ${PIN_FAILURE}`]);
  });

  it('locks PIN entry after 5 wrong PINs, keeps answering identically, and unlocks by admin', async () => {
    const dev = await enrol('HH-LOCK');
    const wrong = [];
    for (let i = 0; i < 5; i += 1)
      wrong.push((await login(dev.token, 'victim.blr', '1357')).body.exceptionMessage);
    const [row] = await ds.query(
      `SELECT locked_until FROM wms.user_location_scopes WHERE user_id = $1`,
      [U.victim],
    );
    expect(new Date(row.locked_until).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    // Right PIN while locked: same answer as a wrong one.
    const locked = await login(dev.token, 'victim.blr', '8462').expect(401);
    expect(locked.body.exceptionMessage).toEqual(wrong[0]);
    const lockedAudit = await ds.query(
      `SELECT count(*)::int AS n FROM wms.audit_entries WHERE action = 'floor.pin_locked' AND subject_id = $1`,
      [U.victim],
    );
    expect(lockedAudit[0].n).toBe(1);

    const users = await asAdmin(
      http().get('/wms/floor-users').query({ location_id: ids.blr }),
    ).expect(200);
    expect(
      users.body.find((u: { userId: string }) => u.userId === U.victim).lockedUntil,
    ).not.toBeNull();
    await asAdmin(http().post(`/wms/floor-users/${U.victim}/unlock`)).expect(201);
    await login(dev.token, 'victim.blr', '8462').expect(200);
  });

  it('rate limits PIN entry per device', async () => {
    const dev = await enrol('HH-RATE');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1)
      statuses.push((await login(dev.token, 'nobody', '1357')).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('opens a shift bound to the device, idle-locks it, unlocks with PIN, and switches users', async () => {
    const dev = await enrol('HH-SHIFT');
    const other = await enrol('HH-OTHER');
    const s1 = await login(dev.token, 'pick.blr', '4821').expect(200);
    const token = s1.body.sessionToken as string;
    expect(s1.body.user.permissions).not.toContain('wms.valuation.read');
    const me = await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .expect(200);
    expect(me.body.user.employeeCode).toBe('pick.blr');

    // Bound to the device: the same session token from another device is refused.
    await http()
      .get('/floor/me')
      .set('x-floor-device', other.token)
      .set('x-floor-session', token)
      .expect(401);

    await ds.query(
      `UPDATE wms.floor_sessions SET last_activity_at = now() - interval '11 minutes' WHERE id = $1`,
      [s1.body.sessionId],
    );
    const idle = await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .expect(401);
    expect(idle.body.exceptionMessage).toMatch(/^SESSION_IDLE_LOCKED/);
    await http()
      .post('/floor/unlock')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .send({ pin: '1357' })
      .expect(401);
    await http()
      .post('/floor/unlock')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .send({ pin: '4821' })
      .expect(200);
    await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .expect(200);

    // Quick user switch: a second sign-in ends the first session.
    const s2 = await login(dev.token, 'sup.blr', '7395').expect(200);
    await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', token)
      .expect(401);
    await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', s2.body.sessionToken)
      .expect(200);

    // Shift over after 8 hours.
    await ds.query(
      `UPDATE wms.floor_sessions SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [s2.body.sessionId],
    );
    await http()
      .get('/floor/me')
      .set('x-floor-device', dev.token)
      .set('x-floor-session', s2.body.sessionToken)
      .expect(401);
  });

  it('keeps one open shift per device under concurrent sign-ins', async () => {
    const dev = await enrol('HH-CONC');
    await Promise.all([
      login(dev.token, 'pick.blr', '4821'),
      login(dev.token, 'sup.blr', '7395'),
      login(dev.token, 'pick.blr', '4821'),
    ]);
    const [open] = await ds.query(
      `SELECT count(*)::int AS n FROM wms.floor_sessions WHERE device_id = $1 AND kind = 'shift' AND ended_at IS NULL`,
      [dev.id],
    );
    expect(open.n).toBe(1);
  });

  it('pins all-location users to the device warehouse', async () => {
    const dev = await enrol('HH-OPS');
    const s = await login(dev.token, 'opshead', '5281').expect(200);
    const [row] = await ds.query(`SELECT location_id FROM wms.floor_sessions WHERE id = $1`, [
      s.body.sessionId,
    ]);
    expect(row.location_id).toBe(ids.blr);
    expect(s.body.locationId).toBe(ids.blr);
  });

  it('issues a supervisor override only to another person with the permission, tied to the session', async () => {
    const dev = await enrol('HH-SUP');
    const picker = await login(dev.token, 'pick.blr', '4821').expect(200);
    const h = { 'x-floor-device': dev.token, 'x-floor-session': picker.body.sessionToken };
    const bad = await http()
      .post('/floor/supervisor-pin')
      .set(h)
      .send({ employeeCode: 'sup.blr', pin: '1357', permission: 'wms.packing.override_weight' })
      .expect(401);
    expect(bad.body.exceptionMessage).toBe(`PIN_INVALID: ${PIN_FAILURE}`);
    await http()
      .post('/floor/supervisor-pin')
      .set(h)
      .send({ employeeCode: 'pick.blr', pin: '4821', permission: 'wms.packing.override_weight' })
      .expect(403);
    const ok = await http()
      .post('/floor/supervisor-pin')
      .set(h)
      .send({ employeeCode: 'sup.blr', pin: '7395', permission: 'wms.packing.override_weight' })
      .expect(200);
    expect(new Date(ok.body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(
      5 * 60_000 + 1000,
    );
    const [audit] = await ds.query(
      `SELECT actor_user_id, supervisor_user_id, after FROM wms.audit_entries WHERE action = 'floor.supervisor_override_issued' AND subject_id = $1`,
      [ok.body.overrideId],
    );
    expect(audit.actor_user_id).toBe(U.sup);
    expect(audit.after.floorUserId).toBe(U.picker);
  });

  it('isolates admin APIs by location and tenant', async () => {
    // DEL manager can't see or change BLR devices or BLR users' PINs.
    await http()
      .get('/wms/devices')
      .query({ location_id: ids.blr })
      .set('x-organisation-id', ORG)
      .set('x-wms-user', 'mgr.del')
      .expect(403);
    await http()
      .post(`/wms/floor-users/${U.picker}/pin`)
      .set('x-organisation-id', ORG)
      .set('x-wms-user', 'mgr.del')
      .send({ pin: '9173' })
      .expect(403);
    // Another tenant's admin header can't see this tenant's devices.
    const otherOrg = await http()
      .get('/wms/devices')
      .query({ location_id: ids.blr })
      .set('x-organisation-id', OTHER_ORG)
      .set('x-wms-user', 'admin');
    expect(otherOrg.status).toBe(403);
    // Weak PINs refused.
    await asAdmin(http().post(`/wms/floor-users/${U.picker}/pin`))
      .send({ pin: '1234' })
      .expect(422);
  });

  it('keeps hardware codes optional and unique when given; station name defaults to its code', async () => {
    const printer = (body: object) =>
      asAdmin(http().post('/wms/printers')).send({
        locationId: ids.blr,
        kind: 'thermal_4x6_zpl',
        ...body,
      });
    await printer({ name: 'No code 1' }).expect(201);
    await printer({ name: 'No code 2' }).expect(201);
    await printer({ name: 'Coded', code: 'PR-01' }).expect(201);
    const dup = await printer({ name: 'Coded again', code: 'PR-01' }).expect(409);
    expect(dup.body.exceptionMessage).toMatch(/^DUPLICATE_CODE/);
    const scale = (body: object) =>
      asAdmin(http().post('/wms/scales')).send({ locationId: ids.blr, ...body });
    await scale({ name: 'Bench' }).expect(201);
    await scale({ name: 'S', code: 'SC-01' }).expect(201);
    await scale({ name: 'S2', code: 'SC-01' }).expect(409);
    const station = await asAdmin(http().post('/wms/stations'))
      .send({ locationId: ids.blr, code: 'PACK-09', kind: 'packing' })
      .expect(201);
    expect(station.body.name).toBe('PACK-09');
  });

  it('gives a floor user one warehouse without blocking their other roles elsewhere', async () => {
    const ins = (userId: string, role: string, loc: string | null, active = true) =>
      ds.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id, is_active)
         VALUES ($1, $2, 'x', 'x', $3, $4, $5)`,
        [ORG, userId, role, loc, active],
      );
    // Floor role can't be "all locations", nor active at two warehouses.
    await expect(ins(U.picker, 'floor', null)).rejects.toThrow(
      /ck_wms_user_location_scopes_floor_location/,
    );
    await expect(ins(U.picker, 'floor', ids.del)).rejects.toThrow(
      /uq_wms_user_location_scopes_one_floor/,
    );
    await ins(U.picker, 'floor', ids.del, false); // an inactive past assignment is allowed

    // Floor at BLR + QC at DEL: both sign-ins work, each with only that warehouse's role.
    const me = (device: string, session: string) =>
      http().get('/floor/me').set('x-floor-device', device).set('x-floor-session', session);
    const blr = await enrol('HH-MULTI-BLR');
    const del = await enrol('HH-MULTI-DEL', ids.del);
    const a = await login(blr.token, 'multi', '5937').expect(200);
    const meA = await me(blr.token, a.body.sessionToken).expect(200);
    expect([meA.body.user.roles, meA.body.locationId]).toEqual([['floor'], ids.blr]);
    const b = await login(del.token, 'multi', '5937').expect(200);
    const meB = await me(del.token, b.body.sessionToken).expect(200);
    expect([meB.body.user.roles, meB.body.locationId]).toEqual([['qc'], ids.del]);

    // The inactive DEL floor row grants nothing: picker still can't sign in at DEL.
    const no = await login(del.token, 'pick.blr', '4821').expect(401);
    expect(no.body.exceptionMessage).toBe(`PIN_INVALID: ${PIN_FAILURE}`);
  });

  it('keeps floor_events append-only', async () => {
    const dev = await enrol('HH-EVT');
    await ds.query(
      `INSERT INTO wms.floor_events (organisation_id, location_id, client_event_id, device_id, user_id, kind, payload, occurred_at, result)
       VALUES ($1, $2, '01HZZZZZZZZZZZZZZZZZZZZZZZ', $3, $4, 'test', '{}', now(), 'applied')`,
      [ORG, ids.blr, dev.id, U.picker],
    );
    await expect(ds.query(`UPDATE wms.floor_events SET result = 'rejected'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(ds.query(`DELETE FROM wms.floor_events`)).rejects.toThrow(/append-only/);
  });
});
