import { QueryRunner } from 'typeorm';
import { ImportJobsAndMappings1765370600000 } from './1765370600000-ImportJobsAndMappings';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('ImportJobsAndMappings migration', () => {
  const migration = new ImportJobsAndMappings1765370600000();

  it('creates both tables with tenant columns and a unique mapping name per organisation', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const jobs = sql.find((s) => s.startsWith('CREATE TABLE "import_jobs"'));
    const mappings = sql.find((s) => s.startsWith('CREATE TABLE "import_mappings"'));
    expect(jobs).toContain('"organisation_id" uuid NOT NULL');
    expect(jobs).toContain(
      "CHECK (\"status\" IN ('preview', 'queued', 'running', 'done', 'failed'))",
    );
    expect(mappings).toContain('"mapping" jsonb NOT NULL');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "ux_import_mappings_org_kind_name" ON "import_mappings" ("organisation_id", "kind", "name")',
    );
  });

  it('drops every table it created on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual(['DROP TABLE "import_mappings"', 'DROP TABLE "import_jobs"']);
  });
});
