import { QueryRunner } from 'typeorm';
import { OrdersTrigramSearch1765370000000 } from './1765370000000-OrdersTrigramSearch';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('OrdersTrigramSearch migration', () => {
  const migration = new OrdersTrigramSearch1765370000000();
  const columns = ['order_no', 'channel_order_id', 'customer_name', 'customer_phone'];

  it('installs pg_trgm before creating a GIN trigram index per searched column', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    expect(sql[0]).toBe('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    for (const column of columns)
      expect(sql).toContain(
        `CREATE INDEX "ix_orders_${column}_trgm" ON "orders" USING gin ("${column}" gin_trgm_ops)`,
      );
  });

  it('drops the indexes but leaves the shared extension on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    for (const column of columns) expect(sql).toContain(`DROP INDEX "ix_orders_${column}_trgm"`);
    expect(sql.some((s) => /EXTENSION/i.test(s))).toBe(false);
  });
});
