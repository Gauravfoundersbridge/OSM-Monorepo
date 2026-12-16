import { QueryRunner } from 'typeorm';
import { BooksInvoices1765699200000, INVOICE_TABLES } from './1765699200000-BooksInvoices';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksInvoices migration', () => {
  const migration = new BooksInvoices1765699200000();

  it('creates the invoice tables with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of INVOICE_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('CONSTRAINT "ck_invoices_posted"');
    expect(all).toContain('"uq_invoices_no"');
  });

  it('drops the tables in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([...INVOICE_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`));
  });
});
