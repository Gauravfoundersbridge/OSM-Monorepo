import { MigrationInterface, QueryRunner } from 'typeorm';
import { DEFAULT_ROLE_TEMPLATES } from '../../auth-scopes/permissions';

/**
 * Phase 10 (Build Spec 1 §11 public API, §12 webhooks out, §14 permissions; design note 11):
 * brand API keys, outbound webhook subscriptions + delivery log, and permission role templates
 * (built-in rows have `organisation_id` NULL; a brand may override a role with its own row).
 */
export class ApiKeysWebhooksRoles1765470000000 implements MigrationInterface {
  name = 'ApiKeysWebhooksRoles1765470000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "oms_role_templates" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid,
        "role" varchar(40) NOT NULL,
        "label" varchar(80) NOT NULL,
        "permissions" text[] NOT NULL DEFAULT '{}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_oms_role_templates" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_oms_role_templates_role" ON "oms_role_templates" (COALESCE("organisation_id", '00000000-0000-0000-0000-000000000000'::uuid), "role")`,
    );
    for (const t of DEFAULT_ROLE_TEMPLATES)
      await q.query(
        `INSERT INTO "oms_role_templates" ("organisation_id", "role", "label", "permissions") VALUES (NULL, $1, $2, $3)`,
        [t.role, t.label, t.permissions],
      );

    await q.query(`
      CREATE TABLE "api_keys" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "name" varchar(80) NOT NULL,
        "prefix" varchar(20) NOT NULL,
        "key_hash" char(64) NOT NULL,
        "scopes" text[] NOT NULL DEFAULT '{}',
        "rate_limit_per_min" integer NOT NULL DEFAULT 120,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" varchar(128),
        "last_used_at" timestamptz,
        "revoked_at" timestamptz,
        CONSTRAINT "pk_api_keys" PRIMARY KEY ("id"),
        CONSTRAINT "ck_api_keys_rate" CHECK ("rate_limit_per_min" BETWEEN 1 AND 6000)
      )`);
    await q.query(`CREATE UNIQUE INDEX "uq_api_keys_hash" ON "api_keys" ("key_hash")`);
    await q.query(
      `CREATE INDEX "ix_api_keys_org" ON "api_keys" ("organisation_id", "created_at" DESC)`,
    );

    await q.query(`
      CREATE TABLE "webhook_subscriptions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "url" varchar(500) NOT NULL,
        "description" varchar(200),
        "event_types" text[] NOT NULL,
        "secret_enc" text NOT NULL,
        "active" boolean NOT NULL DEFAULT true,
        "consecutive_failures" integer NOT NULL DEFAULT 0,
        "last_delivery_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" varchar(128),
        CONSTRAINT "pk_webhook_subscriptions" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE INDEX "ix_webhook_subscriptions_org" ON "webhook_subscriptions" ("organisation_id") WHERE "active"`,
    );

    await q.query(`
      CREATE TABLE "webhook_deliveries" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "subscription_id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "event_type" varchar(80) NOT NULL,
        "payload" jsonb NOT NULL,
        "attempt" integer NOT NULL DEFAULT 0,
        "status" varchar(10) NOT NULL DEFAULT 'pending',
        "response_code" integer,
        "response_body" varchar(500),
        "error" varchar(500),
        "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
        "delivered_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_webhook_deliveries" PRIMARY KEY ("id"),
        CONSTRAINT "fk_webhook_deliveries_subscription" FOREIGN KEY ("subscription_id") REFERENCES "webhook_subscriptions" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_webhook_deliveries_status" CHECK ("status" IN ('pending', 'delivered', 'failed', 'dead'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_webhook_deliveries_event" ON "webhook_deliveries" ("subscription_id", "event_id")`,
    );
    await q.query(
      `CREATE INDEX "ix_webhook_deliveries_due" ON "webhook_deliveries" ("next_attempt_at") WHERE "status" IN ('pending', 'failed')`,
    );
    await q.query(
      `CREATE INDEX "ix_webhook_deliveries_org" ON "webhook_deliveries" ("organisation_id", "created_at" DESC)`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "webhook_deliveries"`);
    await q.query(`DROP TABLE IF EXISTS "webhook_subscriptions"`);
    await q.query(`DROP TABLE IF EXISTS "api_keys"`);
    await q.query(`DROP TABLE IF EXISTS "oms_role_templates"`);
  }
}
