import { QueryRunner } from 'typeorm';
import { BooksMessaging1765958400000, MESSAGING_TABLES } from './1765958400000-BooksMessaging';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksMessaging migration', () => {
  const migration = new BooksMessaging1765958400000();

  it('creates the tables with forced row-level security and the once-only reminder index', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of MESSAGING_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('CREATE UNIQUE INDEX "uq_reminder_log_once"');
    expect(all).toContain('ADD COLUMN "reminders_stopped"');
    expect(all).toContain('CREATE POLICY "scheduler_scan" ON "books"."reminder_rules"');
  });

  it('down removes the invoice columns, then the tables in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toContain('DROP COLUMN "reminders_stop_reason"');
    expect(sql.slice(1)).toEqual(
      [...MESSAGING_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
  });
});
