import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 NDR management (Build Spec 1 §7.1, §9 `ndr_cases`, `ndr_contacts`; design note 07):
 * one case per shipment while unresolved (attempts counted on it), the customer contact log
 * (prompts, replies, calls) and the case timeline (attempts, actions, courier acks, notes).
 */
export class NdrManagement1765420000000 implements MigrationInterface {
  name = 'NdrManagement1765420000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "ndr_cases" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "awb" varchar(64),
        "courier_account_id" uuid NOT NULL,
        "location_id" uuid,
        "destination_pincode" char(6),
        "attempt_no" integer NOT NULL DEFAULT 1,
        "courier_reason_raw" text,
        "reason_code" varchar(40) NOT NULL DEFAULT 'other',
        "raised_at" timestamptz NOT NULL DEFAULT now(),
        "last_attempt_at" timestamptz NOT NULL DEFAULT now(),
        "deadline_at" timestamptz,
        "status" varchar(24) NOT NULL DEFAULT 'open',
        "contact_status" varchar(16) NOT NULL DEFAULT 'none',
        "customer_response" varchar(16),
        "customer_response_at" timestamptz,
        "response_payload" jsonb,
        "action" varchar(16),
        "action_payload" jsonb,
        "action_sent_at" timestamptz,
        "action_channel" varchar(8),
        "courier_ack" varchar(10),
        "courier_ack_at" timestamptz,
        "courier_reference" varchar(128),
        "assigned_to" varchar(128),
        "outcome" varchar(16),
        "closed_at" timestamptz,
        "fake_attempt" boolean NOT NULL DEFAULT false,
        "fake_attempt_note" text,
        "priority" boolean NOT NULL DEFAULT false,
        "cod_amount_paise" bigint NOT NULL DEFAULT 0,
        "order_value_paise" bigint NOT NULL DEFAULT 0,
        "version" integer NOT NULL DEFAULT 1,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_ndr_cases" PRIMARY KEY ("id"),
        CONSTRAINT "fk_ndr_cases_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_ndr_cases_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_ndr_cases_status" CHECK ("status" IN ('open','awaiting_customer','customer_responded',
          'action_sent','reattempt_scheduled','converted_to_rto','delivered_after_ndr','closed'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_ndr_cases_shipment_active" ON "ndr_cases" ("shipment_id") WHERE "closed_at" IS NULL`,
    );
    await q.query(
      `CREATE INDEX "ix_ndr_cases_org_status_raised" ON "ndr_cases" ("organisation_id", "status", "raised_at" DESC)`,
    );
    await q.query(
      `CREATE INDEX "ix_ndr_cases_org_reason" ON "ndr_cases" ("organisation_id", "reason_code")`,
    );
    await q.query(`CREATE INDEX "ix_ndr_cases_order" ON "ndr_cases" ("order_id")`);

    await q.query(`
      CREATE TABLE "ndr_contacts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "case_id" uuid NOT NULL,
        "channel" varchar(10) NOT NULL,
        "direction" varchar(3) NOT NULL DEFAULT 'out',
        "template" varchar(64),
        "context_id" uuid,
        "status" varchar(10) NOT NULL DEFAULT 'queued',
        "outcome" varchar(32),
        "body" jsonb NOT NULL DEFAULT '{}',
        "provider_message_id" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" varchar(128),
        CONSTRAINT "pk_ndr_contacts" PRIMARY KEY ("id"),
        CONSTRAINT "fk_ndr_contacts_case" FOREIGN KEY ("case_id") REFERENCES "ndr_cases" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_ndr_contacts_context" ON "ndr_contacts" ("context_id") WHERE "context_id" IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "ix_ndr_contacts_case" ON "ndr_contacts" ("case_id", "created_at")`,
    );

    await q.query(`
      CREATE TABLE "ndr_case_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "case_id" uuid NOT NULL,
        "kind" varchar(16) NOT NULL,
        "summary" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}',
        "at" timestamptz NOT NULL DEFAULT now(),
        "by" varchar(128),
        CONSTRAINT "pk_ndr_case_events" PRIMARY KEY ("id"),
        CONSTRAINT "fk_ndr_case_events_case" FOREIGN KEY ("case_id") REFERENCES "ndr_cases" ("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "ix_ndr_case_events_case" ON "ndr_case_events" ("case_id", "at")`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "ndr_case_events"`);
    await q.query(`DROP TABLE IF EXISTS "ndr_contacts"`);
    await q.query(`DROP TABLE IF EXISTS "ndr_cases"`);
  }
}
