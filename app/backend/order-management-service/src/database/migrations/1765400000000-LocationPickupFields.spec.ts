import { QueryRunner } from 'typeorm';
import { LocationPickupFields1765400000000 } from './1765400000000-LocationPickupFields';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('LocationPickupFields migration', () => {
  const migration = new LocationPickupFields1765400000000();

  it('adds pickup contact columns and one default location per organisation', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    for (const column of [
      '"contact_name" varchar(120)',
      '"contact_phone" varchar(20)',
      '"contact_email" varchar(160)',
      '"is_default" boolean NOT NULL DEFAULT false',
    ])
      expect(sql[0]).toContain(column);
    expect(sql[1]).toBe(
      'CREATE UNIQUE INDEX "uq_locations_org_default" ON "locations" ("organisation_id") WHERE "is_default"',
    );
  });

  it('removes them on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe('DROP INDEX "uq_locations_org_default"');
    expect(sql[1]).toContain('DROP COLUMN "contact_name"');
  });
});
