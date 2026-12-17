import { QueryRunner } from 'typeorm';
import { B8A_TABLES, BooksReports1766390400000 } from './1766390400000-BooksReports';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksReports migration', () => {
  const migration = new BooksReports1766390400000();

  it('creates the tables with forced row-level security and lets reports be sent', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of B8A_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain(
      'CREATE POLICY "scheduler_scan" ON "books"."report_schedules" FOR SELECT',
    );
    expect(all).toContain('"uq_report_views_name"');
    expect(all).toContain('"ck_report_schedules_when"');
    expect(all).toMatch(
      /ck_outbound_messages_kind" CHECK \("document_kind" IN \([^)]*'report'\)\)/,
    );
  });

  it('undoes in reverse order and removes report messages first', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe(`DELETE FROM "books"."outbound_messages" WHERE "document_kind" = 'report'`);
    expect(sql.slice(-3)).toEqual([
      'DROP TABLE "books"."report_runs"',
      'DROP TABLE "books"."report_schedules"',
      'DROP TABLE "books"."report_views"',
    ]);
    expect(sql.join('\n')).not.toContain("'report')");
  });
});
