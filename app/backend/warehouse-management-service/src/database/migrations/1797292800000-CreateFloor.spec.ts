import { QueryRunner } from 'typeorm';
import { CreateFloor1797292800000 } from './1797292800000-CreateFloor';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

const TABLES = [
  'printers',
  'scales',
  'box_presets',
  'stations',
  'floor_devices',
  'floor_sessions',
  'floor_task_claims',
  'floor_events',
  'floor_rate_limits',
];

describe('CreateFloor migration (P6-DB-01)', () => {
  const migration = new CreateFloor1797292800000();

  it('creates hardware before stations and devices before sessions, claims and events', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const at = (table: string): number =>
      sql.findIndex((s) => s.startsWith(`CREATE TABLE "wms"."${table}"`));
    for (const table of TABLES) expect(at(table)).toBeGreaterThanOrEqual(0);
    expect(at('printers')).toBeLessThan(at('stations'));
    expect(at('scales')).toBeLessThan(at('stations'));
    expect(at('stations')).toBeLessThan(at('floor_devices'));
    for (const table of ['floor_sessions', 'floor_task_claims', 'floor_events'])
      expect(at('floor_devices')).toBeLessThan(at(table));
  });

  it('makes floor_events append-only and replay-safe', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain(
      '"uq_wms_floor_events_client" UNIQUE ("organisation_id", "client_event_id")',
    );
    expect(all).toContain('BEFORE UPDATE OR DELETE ON "wms"."floor_events"');
    expect(all).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON "wms"."floor_events" FROM PUBLIC');
  });

  it('binds at most one open shift session to a device', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    expect(sql.join('\n')).toContain(
      'CREATE UNIQUE INDEX "uq_wms_floor_sessions_open_shift" ON "wms"."floor_sessions" ("device_id") WHERE "kind" = \'shift\' AND "ended_at" IS NULL',
    );
  });

  it('allows one open claim per task', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    expect(sql.join('\n')).toContain(
      'CREATE UNIQUE INDEX "uq_wms_floor_task_claims_open" ON "wms"."floor_task_claims" ("task_kind", "task_id") WHERE "released_at" IS NULL',
    );
  });

  it('gives the floor role exactly one warehouse', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain(`CHECK ("role_code" <> 'floor' OR "location_id" IS NOT NULL)`);
    expect(all).toContain(
      `ON "wms"."user_location_scopes" ("organisation_id", "user_id") WHERE "role_code" = 'floor' AND "is_active"`,
    );
  });

  it('drops every table it created, children first, and the PIN column', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const dropped = sql
      .filter((s) => s.startsWith('DROP TABLE'))
      .map((s) => /"wms"\."(\w+)"/.exec(s)?.[1]);
    expect(dropped).toEqual([
      'floor_rate_limits',
      'floor_events',
      'floor_task_claims',
      'floor_sessions',
      'floor_devices',
      'stations',
      'box_presets',
      'scales',
      'printers',
    ]);
    expect(sql.slice(-3)).toEqual([
      'DROP INDEX "wms"."uq_wms_user_location_scopes_one_floor"',
      'ALTER TABLE "wms"."user_location_scopes" DROP CONSTRAINT "ck_wms_user_location_scopes_floor_location"',
      'ALTER TABLE "wms"."user_location_scopes" DROP COLUMN "pin_set_at"',
    ]);
  });
});
