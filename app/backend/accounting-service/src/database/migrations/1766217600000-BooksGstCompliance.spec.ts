import { QueryRunner } from 'typeorm';
import {
  BooksGstCompliance1766217600000,
  GST_COMPLIANCE_TABLES,
  NEW_JOURNAL_SOURCES,
} from './1766217600000-BooksGstCompliance';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksGstCompliance migration', () => {
  const migration = new BooksGstCompliance1766217600000();

  it('adds the journal sources and every table with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(sql.slice(0, NEW_JOURNAL_SOURCES.length)).toEqual(
      NEW_JOURNAL_SOURCES.map(
        (s) => `ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`,
      ),
    );
    for (const table of GST_COMPLIANCE_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    // One return per GSTIN, type and period; a filed return has its ARN; one live IRN and
    // e-way bill per document; the portal password is never a column.
    expect(all).toContain('"uq_gst_returns_period"');
    expect(all).toContain('"ck_gst_returns_filed"');
    expect(all).toContain('"uq_einvoices_active"');
    expect(all).toContain('"uq_eway_bills_active"');
    expect(all).toContain('"fk_tds_deductions_challan"');
    expect(all).not.toMatch(/password|otp/i);
  });

  it('drops everything in reverse order and rebuilds the enum without gst and tds', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const drops = sql.filter((s) => s.startsWith('DROP TABLE'));
    expect(drops).toEqual(
      [...GST_COMPLIANCE_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
    const rebuilt = sql.find((s) => s.startsWith('CREATE TYPE'))!;
    expect(rebuilt).toContain("'bank'");
    for (const s of NEW_JOURNAL_SOURCES) expect(rebuilt).not.toContain(`'${s}'`);
  });
});
