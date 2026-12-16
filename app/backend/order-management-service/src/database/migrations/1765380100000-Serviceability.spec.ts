import { QueryRunner } from 'typeorm';
import { Serviceability1765380100000 } from './1765380100000-Serviceability';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('Serviceability migration', () => {
  const migration = new Serviceability1765380100000();

  it('keys coverage per organisation, account, pincode and mode', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "uq_serviceability_org_account_pincode_mode" ON "serviceability" ("organisation_id", "courier_account_id", "pincode", "mode")',
    );
    const table = sql.find((s) => s.startsWith('CREATE TABLE "serviceability"')) ?? '';
    expect(table).toContain('"organisation_id" uuid NOT NULL');
    expect(table).toContain("CHECK (\"mode\" IN ('surface', 'air', 'express'))");
  });

  it('removes coverage and overrides together with their courier account', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const fks = sql.filter((s) =>
      s.includes('REFERENCES "courier_accounts" ("id") ON DELETE CASCADE'),
    );
    expect(fks).toHaveLength(2);
    const overrides =
      sql.find((s) => s.startsWith('CREATE TABLE "serviceability_overrides"')) ?? '';
    expect(overrides).toContain("CHECK (\"action\" IN ('block', 'prefer'))");
  });

  it('drops indexes before their tables on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const index = (statement: string) => sql.indexOf(statement);
    expect(index('DROP INDEX "uq_serviceability_org_account_pincode_mode"')).toBeLessThan(
      index('DROP TABLE "serviceability"'),
    );
    expect(sql).toContain('DROP TABLE "serviceability_overrides"');
  });
});
