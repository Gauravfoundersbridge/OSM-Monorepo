import { QueryRunner } from 'typeorm';
import { ReturnsRtoRefundsCustomers1765430000000 } from './1765430000000-ReturnsRtoRefundsCustomers';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('ReturnsRtoRefundsCustomers migration', () => {
  const migration = new ReturnsRtoRefundsCustomers1765430000000();

  it('creates the returns, refunds, RTO and customer v2 tables', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of [
      'returns',
      'return_items',
      'return_events',
      'refunds',
      'refund_approvals',
      'refund_events',
      'rto_cases',
      'customer_credit_entries',
      'customer_merge_requests',
      'customer_events',
    ])
      expect(all).toContain(`CREATE TABLE "${table}"`);
    expect(all).toContain(`ADD COLUMN "direction" varchar(8) NOT NULL DEFAULT 'forward'`);
    expect(all).toContain(
      'CREATE UNIQUE INDEX "uq_rto_cases_shipment" ON "rto_cases" ("shipment_id")',
    );
    expect(all).toContain(
      'CREATE UNIQUE INDEX "uq_refund_approvals_refund_by" ON "refund_approvals" ("refund_id", "by")',
    );
    expect(all).toContain('CHECK ("survivor_id" <> "merged_id")');
    expect(all).toContain('ADD COLUMN "credit_balance_paise" bigint NOT NULL DEFAULT 0');
  });

  it('drops everything it created, newest first', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe('DROP TABLE IF EXISTS "customer_events"');
    expect(sql.indexOf('DROP TABLE IF EXISTS "refunds"')).toBeLessThan(
      sql.indexOf('DROP TABLE IF EXISTS "returns"'),
    );
    expect(sql).toContain('ALTER TABLE "shipments" DROP COLUMN "direction"');
    expect(sql[sql.length - 1]).toBe('DROP SEQUENCE IF EXISTS "return_no_seq"');
  });
});
