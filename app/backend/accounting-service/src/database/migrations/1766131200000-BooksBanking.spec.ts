import { QueryRunner } from 'typeorm';
import {
  BANKING_TABLES,
  BooksBanking1766131200000,
  NEW_JOURNAL_SOURCES,
} from './1766131200000-BooksBanking';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksBanking migration', () => {
  const migration = new BooksBanking1766131200000();

  it('adds the bank journal source and every table with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(sql.slice(0, NEW_JOURNAL_SOURCES.length)).toEqual(
      NEW_JOURNAL_SOURCES.map(
        (s) => `ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`,
      ),
    );
    for (const table of BANKING_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    // Only the last 4 digits of an account number; a statement line once; one draft reconciliation.
    expect(all).toContain('"account_no_last4" char(4)');
    expect(all).not.toMatch(/"account_number"/);
    expect(all).toContain('"uq_bank_transactions_fingerprint"');
    expect(all).toContain('"uq_bank_reconciliations_draft"');
    expect(all).toContain('"uq_bank_clearings_line"');
  });

  it('drops the tables in reverse order and rebuilds the enum without bank', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql.slice(0, BANKING_TABLES.length)).toEqual(
      [...BANKING_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`),
    );
    const rebuilt = sql.find((s) => s.startsWith('CREATE TYPE'))!;
    expect(rebuilt).toContain("'vendor_credit'");
    for (const s of NEW_JOURNAL_SOURCES) expect(rebuilt).not.toContain(`'${s}'`);
  });
});
