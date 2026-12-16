import { QueryRunner } from 'typeorm';
import {
  BooksSalesDocuments1765872000000,
  SALES_DOCUMENT_TABLES,
} from './1765872000000-BooksSalesDocuments';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksSalesDocuments migration', () => {
  const migration = new BooksSalesDocuments1765872000000();

  it('creates the tables with forced row-level security and links invoices to them', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of SALES_DOCUMENT_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain(`'sales_order', 'estimate', 'challan'`);
    expect(all).toContain('ADD COLUMN "source_line_id"');
    expect(all).toContain('CREATE UNIQUE INDEX "uq_invoices_recurring_run"');
    expect(all).toContain('CREATE POLICY "scheduler_scan" ON "books"."recurring_invoices"');
  });

  it('down removes the invoice links first, then the tables in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toContain('DROP COLUMN "source_line_id"');
    expect(sql.slice(-SALES_DOCUMENT_TABLES.length)).toEqual(
      [...SALES_DOCUMENT_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
  });
});
