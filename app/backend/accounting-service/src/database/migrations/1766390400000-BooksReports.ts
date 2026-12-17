import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B8a — the report viewer (docs/accounting/25-b8a-reports.md, Spec 3 §16):
 *  - report_views: saved choices for a report ("Monthly P&L, website only"), per company;
 *  - report_schedules: a report emailed weekly or monthly, with a moving period;
 *  - report_runs: each file a schedule produced (kept so the sending log can attach it
 *    and so it can be downloaded again).
 * Scheduled reports go out through the sending log as document kind `report`.
 * Reports themselves read journal lines; no table changes for them.
 */
export const B8A_TABLES = ['report_views', 'report_schedules', 'report_runs'] as const;

const MESSAGE_KINDS = [
  'invoice',
  'credit_note',
  'estimate',
  'sales_order',
  'challan',
  'payment_receipt',
  'statement',
  'reminder',
];

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const ORG = `
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT`;
const CODE = `"report_code" varchar(48) NOT NULL CHECK ("report_code" ~ '^[a-z0-9_]+$')`;

export class BooksReports1766390400000 implements MigrationInterface {
  name = 'BooksReports1766390400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`
      CREATE TABLE "books"."report_views" (${ORG},
        ${CODE},
        "name" varchar(80) NOT NULL CHECK (length(btrim("name")) > 0),
        "params" jsonb NOT NULL DEFAULT '{}'::jsonb,${AUDIT})`);
    await q(
      `CREATE UNIQUE INDEX "uq_report_views_name" ON "books"."report_views" ("organisation_id", "entity_id", "report_code", lower("name"))`,
    );
    await q(`
      CREATE TABLE "books"."report_schedules" (${ORG},
        ${CODE},
        "name" varchar(80) NOT NULL CHECK (length(btrim("name")) > 0),
        "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "file_format" varchar(4) NOT NULL,
        "frequency" varchar(8) NOT NULL,
        "day_of_week" smallint,
        "day_of_month" smallint,
        "recipients" text[] NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "next_run_on" date NOT NULL,
        "last_run_at" timestamptz,
        "last_status" varchar(8),
        "last_error" text,${AUDIT},
        CONSTRAINT "ck_report_schedules_format" CHECK ("file_format" IN ('csv', 'xlsx', 'pdf')),
        CONSTRAINT "ck_report_schedules_when" CHECK (
          ("frequency" = 'weekly' AND "day_of_week" BETWEEN 1 AND 7 AND "day_of_month" IS NULL) OR
          ("frequency" = 'monthly' AND "day_of_month" BETWEEN 1 AND 28 AND "day_of_week" IS NULL)),
        CONSTRAINT "ck_report_schedules_recipients" CHECK (cardinality("recipients") BETWEEN 1 AND 10),
        CONSTRAINT "ck_report_schedules_status" CHECK ("last_status" IS NULL OR "last_status" IN ('sent', 'queued', 'failed')))`);
    await q(
      `CREATE INDEX "ix_report_schedules_due" ON "books"."report_schedules" ("next_run_on") WHERE "is_active"`,
    );
    await q(`
      CREATE TABLE "books"."report_runs" (${ORG},
        "schedule_id" uuid REFERENCES "books"."report_schedules" ("id") ON DELETE CASCADE,
        ${CODE},
        "subtitle" varchar(200) NOT NULL,
        "file_format" varchar(4) NOT NULL CHECK ("file_format" IN ('csv', 'xlsx', 'pdf')),
        "file_name" varchar(200) NOT NULL,
        "content" bytea NOT NULL,
        "bytes" integer NOT NULL CHECK ("bytes" BETWEEN 1 AND 10485760),
        "message_id" uuid REFERENCES "books"."outbound_messages" ("id") ON DELETE SET NULL,
        "status" varchar(8) NOT NULL CHECK ("status" IN ('sent', 'queued', 'failed')),
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now())`);
    await q(
      `CREATE INDEX "ix_report_runs_schedule" ON "books"."report_runs" ("schedule_id", "created_at" DESC)`,
    );

    for (const table of B8A_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
    // The daily scheduler finds due schedules across organisations (read only), as for
    // recurring journals; each schedule then runs inside its own organisation.
    await q(`
      CREATE POLICY "scheduler_scan" ON "books"."report_schedules" FOR SELECT
        USING (current_setting('app.scheduler_scan', true) = 'on')`);

    await q(`ALTER TABLE "books"."outbound_messages" DROP CONSTRAINT "ck_outbound_messages_kind"`);
    await q(`ALTER TABLE "books"."outbound_messages" ADD CONSTRAINT "ck_outbound_messages_kind"
      CHECK ("document_kind" IN (${[...MESSAGE_KINDS, 'report'].map((x) => `'${x}'`).join(', ')}))`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`DELETE FROM "books"."outbound_messages" WHERE "document_kind" = 'report'`);
    await q(`ALTER TABLE "books"."outbound_messages" DROP CONSTRAINT "ck_outbound_messages_kind"`);
    await q(`ALTER TABLE "books"."outbound_messages" ADD CONSTRAINT "ck_outbound_messages_kind"
      CHECK ("document_kind" IN (${MESSAGE_KINDS.map((x) => `'${x}'`).join(', ')}))`);
    for (const table of [...B8A_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
  }
}
