import { QueryRunner } from 'typeorm';
import { OrderHolds1765370100000 } from './1765370100000-OrderHolds';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('OrderHolds migration', () => {
  const migration = new OrderHolds1765370100000();

  it('creates order_holds with the tenant and allows one open hold per order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const create = sql.find((s) => s.startsWith('CREATE TABLE "order_holds"')) ?? '';
    for (const column of [
      'organisation_id',
      'order_id',
      'reason_code',
      'note',
      'placed_by',
      'placed_at',
      'released_by',
      'released_at',
    ])
      expect(create).toContain(`"${column}"`);
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "uq_order_holds_open" ON "order_holds" ("order_id") WHERE "released_at" IS NULL',
    );
  });

  it('drops the table on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual(['DROP TABLE "order_holds"']);
  });
});
