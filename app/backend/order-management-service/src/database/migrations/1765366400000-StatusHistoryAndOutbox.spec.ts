import { QueryRunner } from 'typeorm';
import { StatusHistoryAndOutbox1765366400000 } from './1765366400000-StatusHistoryAndOutbox';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('StatusHistoryAndOutbox migration', () => {
  const migration = new StatusHistoryAndOutbox1765366400000();

  it('creates the tables before backfilling one opening history row per order and line', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const index = (prefix: string) => sql.findIndex((s) => s.startsWith(prefix));
    expect(index('CREATE TABLE "order_status_history"')).toBeLessThan(
      index('INSERT INTO "order_status_history"'),
    );
    expect(index('CREATE TABLE "order_line_status_history"')).toBeLessThan(
      index('INSERT INTO "order_line_status_history"'),
    );
    expect(sql.join('\n')).toContain('WHERE "published_at" IS NULL');
    expect(sql.some((s) => s.startsWith('INSERT INTO "outbox_events"'))).toBe(false);
  });

  it('drops every table it created on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    for (const table of ['outbox_events', 'order_line_status_history', 'order_status_history'])
      expect(sql).toContain(`DROP TABLE "${table}"`);
  });
});
