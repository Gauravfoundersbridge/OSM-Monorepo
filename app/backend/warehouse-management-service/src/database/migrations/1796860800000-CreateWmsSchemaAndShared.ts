import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * WMS migration 0001 (task.md P1-DB-03, §6.5 "0001-create-schema-wms-and-tenant").
 *
 * Creates schema `wms` and the shared tables every later phase writes to:
 * tenants, outbox_events, audit_entries, approvals, idempotency_keys, user_location_scopes.
 *
 * Conventions (task.md §6): uuid ids via gen_random_uuid(), `organisation_id` on every row,
 * enums as text + CHECK, money as bigint `*_paise`, timestamptz, `version` on editable rows.
 * `audit_entries` is append-only (trigger rejects UPDATE/DELETE), like the ledger will be in P3.
 */
export class CreateWmsSchemaAndShared1796860800000 implements MigrationInterface {
  name = 'CreateWmsSchemaAndShared1796860800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    await queryRunner.query(`CREATE SCHEMA "wms"`);

    await queryRunner.query(`
      CREATE FUNCTION "wms"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'wms.%: rows are append-only (% rejected)', TG_TABLE_NAME, TG_OP
          USING ERRCODE = 'restrict_violation';
      END;
      $$`);

    await queryRunner.query(`
      CREATE TABLE "wms"."tenants" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_tenants_code" UNIQUE ("code")
      )`);

    await queryRunner.query(`
      CREATE TABLE "wms"."outbox_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "event_type" text NOT NULL,
        "aggregate_kind" text NOT NULL,
        "aggregate_id" text NOT NULL,
        "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "occurred_at" timestamptz NOT NULL DEFAULT now(),
        "published_at" timestamptz,
        "attempts" int NOT NULL DEFAULT 0,
        "last_error" text,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX "ix_wms_outbox_unpublished" ON "wms"."outbox_events" ("occurred_at") WHERE "published_at" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "wms"."audit_entries" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid,
        "action" text NOT NULL,
        "subject_kind" text NOT NULL,
        "subject_id" text NOT NULL,
        "actor_user_id" uuid,
        "supervisor_user_id" uuid,
        "device_id" uuid,
        "before" jsonb,
        "after" jsonb,
        "reason" text,
        "occurred_at" timestamptz NOT NULL DEFAULT now(),
        "created_at" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX "ix_wms_audit_subject" ON "wms"."audit_entries" ("organisation_id", "subject_kind", "subject_id")`,
    );
    await queryRunner.query(`
      CREATE TRIGGER "trg_wms_audit_entries_append_only"
        BEFORE UPDATE OR DELETE ON "wms"."audit_entries"
        FOR EACH ROW EXECUTE FUNCTION "wms"."reject_mutation"()`);

    await queryRunner.query(`
      CREATE TABLE "wms"."approvals" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid,
        "subject_kind" text NOT NULL,
        "subject_id" text NOT NULL,
        "required_permission" text NOT NULL,
        "amount_paise" bigint,
        "status" text NOT NULL DEFAULT 'pending',
        "requested_by" uuid,
        "decided_by" uuid,
        "decided_at" timestamptz,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "ck_wms_approvals_status" CHECK ("status" IN ('pending', 'approved', 'rejected')),
        CONSTRAINT "ck_wms_approvals_amount" CHECK ("amount_paise" IS NULL OR "amount_paise" >= 0)
      )`);
    await queryRunner.query(
      `CREATE INDEX "ix_wms_approvals_pending" ON "wms"."approvals" ("organisation_id", "location_id") WHERE "status" = 'pending'`,
    );

    await queryRunner.query(`
      CREATE TABLE "wms"."idempotency_keys" (
        "client_event_id" text PRIMARY KEY,
        "organisation_id" uuid NOT NULL,
        "scope" text NOT NULL,
        "result" jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )`);

    await queryRunner.query(`
      CREATE TABLE "wms"."user_location_scopes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "employee_code" text NOT NULL,
        "display_name" text NOT NULL,
        "role_code" text NOT NULL,
        "location_id" uuid,
        "approval_limit_paise" bigint,
        "pin_hash" text,
        "pin_failed_count" int NOT NULL DEFAULT 0,
        "locked_until" timestamptz,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "ck_wms_uls_role" CHECK ("role_code" IN
          ('warehouse_manager', 'supervisor', 'floor', 'qc', 'ops_head', 'finance', 'admin', 'owner')),
        CONSTRAINT "uq_wms_uls_user_location_role"
          UNIQUE NULLS NOT DISTINCT ("organisation_id", "user_id", "location_id", "role_code")
      )`);
    await queryRunner.query(
      `CREATE INDEX "ix_wms_uls_employee" ON "wms"."user_location_scopes" ("organisation_id", "employee_code")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "wms"."user_location_scopes"`);
    await queryRunner.query(`DROP TABLE "wms"."idempotency_keys"`);
    await queryRunner.query(`DROP TABLE "wms"."approvals"`);
    await queryRunner.query(`DROP TABLE "wms"."audit_entries"`);
    await queryRunner.query(`DROP TABLE "wms"."outbox_events"`);
    await queryRunner.query(`DROP TABLE "wms"."tenants"`);
    await queryRunner.query(`DROP FUNCTION "wms"."reject_mutation"()`);
    await queryRunner.query(`DROP SCHEMA "wms"`);
    // pgcrypto is left installed: it is database-wide and other services may rely on it.
  }
}
