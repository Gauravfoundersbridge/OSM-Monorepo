import { QueryRunner } from 'typeorm';
import {
  BooksLedgerParity1765353600000,
  NEW_ACCOUNT_TYPES,
} from './1765353600000-BooksLedgerParity';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksLedgerParity migration', () => {
  const migration = new BooksLedgerParity1765353600000();

  it('adds the Zoho account types and forced RLS on the new tables', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const type of NEW_ACCOUNT_TYPES)
      expect(all).toContain(`ADD VALUE IF NOT EXISTS '${type}'`);
    for (const table of ['journal_templates', 'recurring_profiles', 'recurring_runs'])
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    expect(all).toContain(
      'CREATE POLICY "scheduler_scan" ON "books"."recurring_profiles" FOR SELECT',
    );
  });

  it('reverts tables before types and rebuilds the account type without the new values', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe('DROP TABLE "books"."recurring_runs"');
    expect(sql.join('\n')).not.toContain("'payment_clearing'");
    expect(sql[sql.length - 1]).toBe('DROP TYPE "books"."account_type_b1"');
  });
});
