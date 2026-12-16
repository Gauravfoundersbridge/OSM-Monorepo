import { QueryRunner } from 'typeorm';
import { BooksReceivables1765785600000, RECEIVABLE_TABLES } from './1765785600000-BooksReceivables';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksReceivables migration', () => {
  const migration = new BooksReceivables1765785600000();

  it('adds the credit_note journal source and creates the tables with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(sql[0]).toBe(
      `ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS 'credit_note'`,
    );
    for (const table of RECEIVABLE_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('CONSTRAINT "ck_payments_received_amounts"');
    expect(all).toContain('CONSTRAINT "ck_receivable_applications_kinds"');
  });

  it('drops the tables in reverse order, then rebuilds the enum without credit_note', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql.slice(0, RECEIVABLE_TABLES.length)).toEqual(
      [...RECEIVABLE_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
    const rebuilt = sql.find((s) => s.startsWith('CREATE TYPE'))!;
    expect(rebuilt).toContain("'recurring'");
    expect(rebuilt).not.toContain('credit_note');
  });
});
