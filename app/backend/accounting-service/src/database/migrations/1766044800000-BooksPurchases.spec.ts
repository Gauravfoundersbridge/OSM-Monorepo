import { QueryRunner } from 'typeorm';
import {
  BooksPurchases1766044800000,
  NEW_JOURNAL_SOURCES,
  PURCHASE_TABLES,
} from './1766044800000-BooksPurchases';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksPurchases migration', () => {
  const migration = new BooksPurchases1766044800000();

  it('adds the journal sources, vendor bank details and every table with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(sql.slice(0, NEW_JOURNAL_SOURCES.length)).toEqual(
      NEW_JOURNAL_SOURCES.map(
        (s) => `ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`,
      ),
    );
    expect(all).toContain('ADD COLUMN "bank_ifsc" char(11)');
    for (const table of PURCHASE_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    // A vendor's bill number once; a warehouse receipt once.
    expect(all).toContain('"uq_bills_vendor_no"');
    expect(all).toContain('"uq_purchase_receives_external"');
    expect(all).toContain('CONSTRAINT "ck_bills_amounts"');
  });

  it('drops the tables in reverse order, the bank columns, and rebuilds the enum without B4 sources', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql.slice(0, PURCHASE_TABLES.length)).toEqual(
      [...PURCHASE_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
    expect(sql[PURCHASE_TABLES.length]).toContain('DROP COLUMN "bank_ifsc"');
    const rebuilt = sql.find((s) => s.startsWith('CREATE TYPE'))!;
    expect(rebuilt).toContain("'credit_note'");
    for (const s of NEW_JOURNAL_SOURCES) expect(rebuilt).not.toContain(s);
  });
});
