import { QueryRunner } from 'typeorm';
import {
  BooksContactsItems1765612800000,
  CONTACT_TABLES,
} from './1765612800000-BooksContactsItems';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('BooksContactsItems migration', () => {
  const migration = new BooksContactsItems1765612800000();

  it('creates the contact and item tables with forced row-level security', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    for (const table of CONTACT_TABLES) {
      expect(all).toContain(`CREATE TABLE "books"."${table}"`);
      expect(all).toContain(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(all).toContain('CONSTRAINT "ck_contacts_gstin"');
    expect(all).toContain('"uq_items_sku"');
  });

  it('drops the tables in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([...CONTACT_TABLES].reverse().map((t) => `DROP TABLE "books"."${t}"`));
  });
});
