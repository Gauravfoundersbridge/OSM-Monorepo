import { QueryRunner } from 'typeorm';
import { BooksPerformance1766563200000 } from './1766563200000-BooksPerformance';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
      return statement.includes('generate_series') ? [{ m: '2026-04-01' }] : [];
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksPerformance migration', () => {
  const migration = new BooksPerformance1766563200000();

  it('partitions journal lines by month and keeps their rules', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain('PARTITION BY RANGE ("journal_date")');
    expect(all).toContain('PRIMARY KEY ("id", "journal_date")');
    expect(all).toContain('UNIQUE ("journal_id", "journal_date", "line_no")');
    expect(all).toContain('"fk_journal_lines_journal"');
    expect(all).toContain('CREATE TRIGGER "trg_journal_lines_guard"');
    expect(all).toContain('ALTER TABLE "books"."journal_lines" FORCE ROW LEVEL SECURITY');
    expect(all).toContain('CREATE TRIGGER "trg_journals_partition"');
    expect(all).toContain('CREATE TRIGGER "trg_bank_clearings_line"');
    // The balance check looks in the journal's own month.
    expect(all).toContain('"journal_id" = NEW.id AND "journal_date" = j.journal_date');
  });

  it('keeps daily totals, counted once when a journal posts', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain('CREATE TABLE "books"."account_day_totals"');
    expect(all).toContain('ALTER TABLE "books"."account_day_totals" FORCE ROW LEVEL SECURITY');
    expect(all).toContain(
      'CREATE CONSTRAINT TRIGGER "trg_journals_day_totals" AFTER INSERT OR UPDATE ON "books"."journals" DEFERRABLE INITIALLY DEFERRED',
    );
    expect(all).toContain(
      "IF NEW.status = 'draft' OR (TG_OP = 'UPDATE' AND OLD.status <> 'draft')",
    );
  });

  it('gives row-level security back to every table it opened up', async () => {
    for (const step of ['up', 'down'] as const) {
      const { runner, sql } = recordingRunner();
      await migration[step](runner);
      for (const table of ['journals', 'accounts', 'bank_clearings', 'journal_lines']) {
        const off = sql.lastIndexOf(`ALTER TABLE "books"."${table}" NO FORCE ROW LEVEL SECURITY`);
        const on = sql.lastIndexOf(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
        expect({ step, table, restored: on > off }).toEqual({ step, table, restored: true });
      }
    }
  });

  it('down goes back to one table with the foreign key from bank clearings', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const all = sql.join('\n');
    expect(all).toContain('DROP TABLE "books"."account_day_totals"');
    expect(all).toContain('PRIMARY KEY ("id")');
    expect(all).toContain('"bank_clearings_journal_line_id_fkey"');
    expect(all).toContain('DROP FUNCTION "books"."ensure_journal_partition"(date)');
  });
});
