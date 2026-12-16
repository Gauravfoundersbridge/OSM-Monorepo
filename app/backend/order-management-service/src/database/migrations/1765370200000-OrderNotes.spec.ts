import { QueryRunner } from 'typeorm';
import { OrderNotes1765370200000 } from './1765370200000-OrderNotes';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('OrderNotes migration', () => {
  const migration = new OrderNotes1765370200000();

  it('creates order_notes with the spec columns before copying legacy notes', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const create = sql.findIndex((s) => s.startsWith('CREATE TABLE "order_notes"'));
    const copy = sql.findIndex((s) => s.startsWith('INSERT INTO "order_notes"'));
    expect(create).toBeGreaterThanOrEqual(0);
    expect(create).toBeLessThan(copy);
    for (const column of ['"mentions" uuid[]', '"attachments" uuid[]', '"pinned" boolean'])
      expect(sql[create]).toContain(column);
    expect(sql[create]).toContain('"organisation_id" uuid NOT NULL');
    expect(sql[copy]).toContain(`btrim("notes") <> ''`);
    expect(sql.join('\n')).toContain('WHERE cardinality("exceptions") > 0');
  });

  it('drops what it created on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([
      'DROP INDEX "ix_orders_open_exceptions"',
      'DROP INDEX "ix_order_notes_order"',
      'DROP TABLE "order_notes"',
    ]);
  });
});
