import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B8c — auditor pack and auditor access (docs/accounting/28-b8c-audit.md, Spec 3
 * §2 roles, §16 "Auditor pack", acceptance scenario 17):
 *  - audit_engagements: an auditor (by email) given read-only access to one company's
 *    fiscal year;
 *  - auditor_packs: the year's reports in one ZIP of Excel files, kept as made.
 */
export const B8C_TABLES = ['audit_engagements', 'auditor_packs'] as const;

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now()`;
const ORG = `
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT`;

export class BooksAudit1766476800000 implements MigrationInterface {
  name = 'BooksAudit1766476800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`
      CREATE TABLE "books"."audit_engagements" (${ORG},
        "auditor_name" varchar(120) NOT NULL CHECK (length(btrim("auditor_name")) > 0),
        "firm" varchar(160),
        "email" varchar(200) NOT NULL CHECK ("email" = lower("email") AND "email" LIKE '%_@_%._%'),
        "year_from" date NOT NULL,
        "year_to" date NOT NULL,
        "status" varchar(8) NOT NULL DEFAULT 'active',
        "notes" text,
        "closed_at" timestamptz,
        "closed_by" varchar(128),${AUDIT},
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "ck_audit_engagements_year" CHECK ("year_from" < "year_to"),
        CONSTRAINT "ck_audit_engagements_status" CHECK ("status" IN ('active', 'closed')))`);
    // One open engagement per auditor, company and year.
    await q(
      `CREATE UNIQUE INDEX "uq_audit_engagements_active" ON "books"."audit_engagements" ("organisation_id", "entity_id", "email", "year_from") WHERE "status" = 'active'`,
    );
    await q(`
      CREATE TABLE "books"."auditor_packs" (${ORG},
        "year_from" date NOT NULL,
        "year_to" date NOT NULL,
        "file_name" varchar(200) NOT NULL,
        "contents" jsonb NOT NULL,
        "warnings" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "content" bytea NOT NULL,
        "bytes" integer NOT NULL CHECK ("bytes" BETWEEN 1 AND 209715200),${AUDIT},
        CONSTRAINT "ck_auditor_packs_year" CHECK ("year_from" < "year_to"))`);
    await q(
      `CREATE INDEX "ix_auditor_packs_year" ON "books"."auditor_packs" ("entity_id", "year_from", "created_at" DESC)`,
    );
    for (const table of B8C_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...B8C_TABLES].reverse())
      await queryRunner.query(`DROP TABLE "books"."${table}"`);
  }
}
