import { QueryRunner } from 'typeorm';
import { SlaAndOrderSettings1765410100000 } from './1765410100000-SlaAndOrderSettings';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('SlaAndOrderSettings migration', () => {
  const migration = new SlaAndOrderSettings1765410100000();

  it('creates settings, SLA tables, location calendar columns and the breach flag', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of ['order_settings', 'sla_definitions', 'location_cutoffs', 'sla_breaches'])
      expect(all).toContain(`CREATE TABLE "${table}"`);
    expect(all).toContain(`ADD COLUMN "timezone" varchar(64) NOT NULL DEFAULT 'Asia/Kolkata'`);
    expect(all).toContain(`ADD COLUMN "holidays" date[] NOT NULL DEFAULT '{}'`);
    expect(all).toContain(`ADD COLUMN "priority" integer NOT NULL DEFAULT 100`);
    expect(all).toContain('CREATE UNIQUE INDEX "uq_sla_breaches_open"');
    expect(all).toContain('WHERE "resolved_at" IS NULL');
    expect(all).toContain(
      'ALTER TABLE "orders" ADD COLUMN "sla_breached" boolean NOT NULL DEFAULT false',
    );
  });

  it('drops everything in reverse on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe('DROP INDEX "ix_orders_org_sla_breached"');
    expect(sql).toContain('DROP TABLE "sla_breaches"');
    expect(sql[sql.length - 1]).toBe('DROP TABLE "order_settings"');
  });
});
