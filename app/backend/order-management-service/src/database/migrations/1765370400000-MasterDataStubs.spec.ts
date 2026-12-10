import { QueryRunner } from 'typeorm';
import { MasterDataStubs1765370400000 } from './1765370400000-MasterDataStubs';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('MasterDataStubs migration', () => {
  const migration = new MasterDataStubs1765370400000();

  it('creates tenant-scoped locations and skus, and a global pincode table', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    const table = (name: string) => sql.find((s) => s.startsWith(`CREATE TABLE "${name}"`)) ?? '';
    expect(table('locations')).toContain('"organisation_id" uuid NOT NULL');
    expect(table('skus')).toContain('"organisation_id" uuid NOT NULL');
    expect(table('skus')).toContain('"mrp_paise" bigint');
    expect(table('pincodes')).not.toContain('organisation_id');
    expect(table('pincodes')).toContain('PRIMARY KEY ("pincode")');
    expect(all).toContain('ON "locations" ("organisation_id", "code")');
    expect(all).toContain('ON "skus" ("organisation_id", "code")');
    expect(sql.some((s) => s.startsWith('INSERT'))).toBe(false);
  });

  it('drops every table it created on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    for (const name of ['pincodes', 'skus', 'locations'])
      expect(sql).toContain(`DROP TABLE "${name}"`);
  });
});
