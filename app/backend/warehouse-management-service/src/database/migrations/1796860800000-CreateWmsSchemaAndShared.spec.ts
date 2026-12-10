import { QueryRunner } from 'typeorm';
import { CreateWmsSchemaAndShared1796860800000 } from './1796860800000-CreateWmsSchemaAndShared';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('CreateWmsSchemaAndShared migration', () => {
  const migration = new CreateWmsSchemaAndShared1796860800000();

  it('creates the schema before any table and all shared tables inside it', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const index = (prefix: string): number => sql.findIndex((s) => s.startsWith(prefix));
    const schema = index('CREATE SCHEMA "wms"');
    expect(schema).toBeGreaterThanOrEqual(0);
    for (const table of [
      'tenants',
      'outbox_events',
      'audit_entries',
      'approvals',
      'idempotency_keys',
      'user_location_scopes',
    ]) {
      expect(index(`CREATE TABLE "wms"."${table}"`)).toBeGreaterThan(schema);
    }
  });

  it('makes audit entries append-only and scopes unique with NULLS NOT DISTINCT', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain('BEFORE UPDATE OR DELETE ON "wms"."audit_entries"');
    expect(all).toContain(
      'UNIQUE NULLS NOT DISTINCT ("organisation_id", "user_id", "location_id", "role_code")',
    );
    expect(all).not.toMatch(/\bfloat|\breal\b|double precision/i);
  });

  it('reverts every object in reverse order and leaves pgcrypto alone', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([
      'DROP TABLE "wms"."user_location_scopes"',
      'DROP TABLE "wms"."idempotency_keys"',
      'DROP TABLE "wms"."approvals"',
      'DROP TABLE "wms"."audit_entries"',
      'DROP TABLE "wms"."outbox_events"',
      'DROP TABLE "wms"."tenants"',
      'DROP FUNCTION "wms"."reject_mutation"()',
      'DROP SCHEMA "wms"',
    ]);
  });
});
