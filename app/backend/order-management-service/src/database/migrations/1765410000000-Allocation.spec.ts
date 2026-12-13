import { QueryRunner } from 'typeorm';
import { Allocation1765410000000 } from './1765410000000-Allocation';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('Allocation migration', () => {
  const migration = new Allocation1765410000000();

  it('creates the rule, decision log, channel rule and WMS stand-in tables', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of [
      'allocation_rules',
      'allocation_rule_versions',
      'allocations',
      'location_channel_rules',
      'wms_stub_stock',
      'wms_stub_reservations',
    ])
      expect(all).toContain(`CREATE TABLE "${table}"`);
    expect(all).toContain('UNIQUE ("organisation_id", "priority") DEFERRABLE INITIALLY DEFERRED');
    expect(all).toContain(
      'CREATE INDEX "ix_allocations_org_order_decided" ON "allocations" ("organisation_id", "order_id", "decided_at" DESC)',
    );
    expect(all).toContain('WHERE "status" = \'active\'');
    expect(all).toContain('CHECK ("on_hand" >= 0 AND "reserved" >= 0 AND "reserved" <= "on_hand")');
    expect(all).toContain('"sku_codes" text[] NOT NULL DEFAULT \'{}\'');
    expect(all).toContain('ADD COLUMN "max_declared_value_paise" bigint');
    expect(sql[sql.length - 1]).toBe(
      'ALTER TABLE "orders" ADD COLUMN "is_split_parent" boolean NOT NULL DEFAULT false',
    );
  });

  it('drops everything on revert, children first', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([
      'ALTER TABLE "orders" DROP COLUMN "is_split_parent"',
      'ALTER TABLE "courier_accounts" DROP COLUMN "max_height_mm", DROP COLUMN "max_width_mm", DROP COLUMN "max_length_mm", DROP COLUMN "max_declared_value_paise"',
      'DROP TABLE "wms_stub_reservations"',
      'DROP TABLE "wms_stub_stock"',
      'DROP TABLE "location_channel_rules"',
      'DROP TABLE "allocations"',
      'DROP TABLE "allocation_rule_versions"',
      'DROP TABLE "allocation_rules"',
    ]);
  });
});
