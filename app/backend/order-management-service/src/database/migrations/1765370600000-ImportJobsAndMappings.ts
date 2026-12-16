import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-11: bulk import v2 (Build Spec 1 §5.4). `import_jobs` keeps the uploaded file, mapping,
 * counters and per-row errors of each run; `import_mappings` holds saved named mappings.
 * Saving a mapping under an existing name replaces it (unique per organisation, kind, name).
 */
export class ImportJobsAndMappings1765370600000 implements MigrationInterface {
  name = 'ImportJobsAndMappings1765370600000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "import_jobs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "kind" varchar(32) NOT NULL,
        "file_name" varchar(255) NOT NULL,
        "file_content" text NOT NULL,
        "mapping" jsonb NOT NULL DEFAULT '{}',
        "status" varchar(16) NOT NULL,
        "total" integer NOT NULL DEFAULT 0,
        "total_rows" integer NOT NULL DEFAULT 0,
        "processed" integer NOT NULL DEFAULT 0,
        "created" integer NOT NULL DEFAULT 0,
        "duplicates" integer NOT NULL DEFAULT 0,
        "failed" integer NOT NULL DEFAULT 0,
        "errors" jsonb NOT NULL DEFAULT '[]',
        "started_at" timestamptz,
        "finished_at" timestamptz,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_import_jobs" PRIMARY KEY ("id"),
        CONSTRAINT "ck_import_jobs_status"
          CHECK ("status" IN ('preview', 'queued', 'running', 'done', 'failed'))
      )`);
    await q.query(
      `CREATE INDEX "ix_import_jobs_org_created" ON "import_jobs" ("organisation_id", "created_at" DESC)`,
    );

    await q.query(`
      CREATE TABLE "import_mappings" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "name" varchar(128) NOT NULL,
        "kind" varchar(32) NOT NULL,
        "mapping" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_import_mappings" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "ux_import_mappings_org_kind_name" ON "import_mappings" ("organisation_id", "kind", "name")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "import_mappings"`);
    await q.query(`DROP TABLE "import_jobs"`);
  }
}
