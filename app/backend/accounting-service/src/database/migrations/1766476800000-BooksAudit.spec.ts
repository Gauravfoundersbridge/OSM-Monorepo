import { QueryRunner } from 'typeorm';
import { B8C_TABLES, BooksAudit1766476800000 } from './1766476800000-BooksAudit';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksAudit migration', () => {
  const migration = new BooksAudit1766476800000();

  it('creates both tables with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of B8C_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('"uq_audit_engagements_active"');
  });

  it('drops them in reverse', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([
      'DROP TABLE "books"."auditor_packs"',
      'DROP TABLE "books"."audit_engagements"',
    ]);
  });
});
