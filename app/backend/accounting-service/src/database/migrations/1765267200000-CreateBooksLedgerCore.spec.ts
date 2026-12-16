import { QueryRunner } from 'typeorm';
import {
  BOOKS_TABLES,
  CreateBooksLedgerCore1765267200000,
} from './1765267200000-CreateBooksLedgerCore';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('CreateBooksLedgerCore migration', () => {
  const migration = new CreateBooksLedgerCore1765267200000();

  it('creates every table in the books schema with a forced RLS policy', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of BOOKS_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      expect(all).toContain(`CREATE POLICY "org_isolation" ON "books"."${table}"`);
    }
    expect(
      sql
        .filter((s) => s.startsWith('CREATE TABLE'))
        .every((s) => s.includes('"organisation_id" uuid NOT NULL')),
    ).toBe(true);
  });

  it('installs the ledger guards: balance at commit, immutability, locked periods', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain('CREATE CONSTRAINT TRIGGER "trg_journals_balance"');
    expect(all).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(all).toContain('books.journal_immutable');
    expect(all).toContain('books.period_locked');
    expect(all).toContain('books.append_only');
  });

  it('creates the schema first and drops it last', async () => {
    const up = recordingRunner();
    await migration.up(up.runner);
    expect(up.sql[0]).toBe('CREATE SCHEMA IF NOT EXISTS "books"');
    const down = recordingRunner();
    await migration.down(down.runner);
    expect(down.sql[0]).toBe('DROP TABLE "books"."posting_exceptions"');
    expect(down.sql[down.sql.length - 1]).toBe('DROP SCHEMA "books"');
  });
});
