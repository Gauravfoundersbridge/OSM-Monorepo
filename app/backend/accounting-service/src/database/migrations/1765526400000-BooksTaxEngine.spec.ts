import { QueryRunner } from 'typeorm';
import { BooksTaxEngine1765526400000, TAX_TABLES } from './1765526400000-BooksTaxEngine';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksTaxEngine migration', () => {
  const migration = new BooksTaxEngine1765526400000();

  it('creates the tax tables with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of TAX_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('CHECK ("state_code" = left("gstin", 2))');
    expect(all).toContain('"uq_tax_rates_open"');
  });

  it('drops the tables in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([...TAX_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`));
  });
});
