import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 7 returns, RTO, refunds and customers (Build Spec 1 §7.2–7.5, §9 `returns`,
 * `return_items`, `refunds`; design note 08): return records with items and a timeline, reverse
 * pickups as `direction = 'reverse'` shipments, refunds with an approval trail, one RTO case per
 * shipment, and customers v2 (blocklist, consent, credit ledger, maker-checker merge, audit).
 */
export class ReturnsRtoRefundsCustomers1765430000000 implements MigrationInterface {
  name = 'ReturnsRtoRefundsCustomers1765430000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SEQUENCE IF NOT EXISTS "return_no_seq" START 100001`);
    await q.query(`CREATE SEQUENCE IF NOT EXISTS "refund_no_seq" START 100001`);

    // Reverse pickups reuse shipments.
    await q.query(
      `ALTER TABLE "shipments" ADD COLUMN "direction" varchar(8) NOT NULL DEFAULT 'forward'`,
    );
    await q.query(`ALTER TABLE "shipments" ADD COLUMN "return_id" uuid`);
    await q.query(
      `ALTER TABLE "shipments" ADD CONSTRAINT "ck_shipments_direction" CHECK ("direction" IN ('forward', 'reverse'))`,
    );
    await q.query(
      `CREATE INDEX "ix_shipments_org_direction_status" ON "shipments" ("organisation_id", "direction", "status")`,
    );

    await q.query(`
      CREATE TABLE "returns" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "return_no" varchar(32) NOT NULL,
        "order_id" uuid NOT NULL,
        "channel" varchar(32) NOT NULL,
        "channel_return_id" varchar(128),
        "source" varchar(12) NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'requested',
        "reason_code" varchar(24) NOT NULL,
        "customer_comment" text,
        "photos" uuid[] NOT NULL DEFAULT '{}',
        "policy_result" jsonb NOT NULL DEFAULT '{}',
        "policy_overridden" boolean NOT NULL DEFAULT false,
        "refund_proposal_paise" bigint NOT NULL DEFAULT 0,
        "refund_method" varchar(16),
        "approved_by" varchar(128),
        "approved_at" timestamptz,
        "rejected_reason" text,
        "reverse_shipment_id" uuid,
        "reverse_awb" varchar(64),
        "reverse_courier" varchar(64),
        "pickup_address" jsonb,
        "return_location_id" uuid,
        "received_location_id" uuid,
        "received_at" timestamptz,
        "qc_result" varchar(10),
        "qc_notes" text,
        "refund_id" uuid,
        "claim_status" varchar(10),
        "claim_note" text,
        "books_credit_note_id" varchar(64),
        "closed_at" timestamptz,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_returns" PRIMARY KEY ("id"),
        CONSTRAINT "fk_returns_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_returns_source" CHECK ("source" IN ('customer', 'marketplace', 'desk')),
        CONSTRAINT "ck_returns_status" CHECK ("status" IN ('requested', 'approved', 'rejected',
          'pickup_scheduled', 'picked_up', 'in_transit', 'received', 'qc_passed', 'qc_failed',
          'refund_pending', 'refunded', 'closed'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_returns_org_no" ON "returns" ("organisation_id", "return_no")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_returns_org_channel_return" ON "returns" ("organisation_id", "channel", "channel_return_id") WHERE "channel_return_id" IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "ix_returns_org_status_created" ON "returns" ("organisation_id", "status", "created_at" DESC)`,
    );
    await q.query(`CREATE INDEX "ix_returns_order" ON "returns" ("order_id")`);
    await q.query(
      `ALTER TABLE "shipments" ADD CONSTRAINT "fk_shipments_return" FOREIGN KEY ("return_id") REFERENCES "returns" ("id") ON DELETE SET NULL`,
    );

    await q.query(`
      CREATE TABLE "return_items" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "return_id" uuid NOT NULL,
        "order_line_id" uuid NOT NULL,
        "sku" varchar(64) NOT NULL,
        "qty" integer NOT NULL,
        "reason_code" varchar(24) NOT NULL,
        "unit_refund_paise" bigint NOT NULL DEFAULT 0,
        "qc_grade" varchar(10),
        "disposition" varchar(10),
        "qc_notes" text,
        "qc_photos" uuid[] NOT NULL DEFAULT '{}',
        CONSTRAINT "pk_return_items" PRIMARY KEY ("id"),
        CONSTRAINT "fk_return_items_return" FOREIGN KEY ("return_id") REFERENCES "returns" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_return_items_line" FOREIGN KEY ("order_line_id") REFERENCES "order_lines" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_return_items_qty" CHECK ("qty" > 0),
        CONSTRAINT "ck_return_items_grade" CHECK ("qc_grade" IS NULL OR "qc_grade" IN ('restock', 'refurbish', 'scrap'))
      )`);
    await q.query(`CREATE INDEX "ix_return_items_return" ON "return_items" ("return_id")`);
    await q.query(`CREATE INDEX "ix_return_items_line" ON "return_items" ("order_line_id")`);

    await q.query(`
      CREATE TABLE "return_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "return_id" uuid NOT NULL,
        "kind" varchar(16) NOT NULL,
        "summary" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}',
        "at" timestamptz NOT NULL DEFAULT now(),
        "by" varchar(128),
        CONSTRAINT "pk_return_events" PRIMARY KEY ("id"),
        CONSTRAINT "fk_return_events_return" FOREIGN KEY ("return_id") REFERENCES "returns" ("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "ix_return_events_return" ON "return_events" ("return_id", "at")`);

    await q.query(`
      CREATE TABLE "refunds" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "refund_no" varchar(32) NOT NULL,
        "order_id" uuid NOT NULL,
        "return_id" uuid,
        "customer_id" uuid,
        "source" varchar(16) NOT NULL,
        "amount_paise" bigint NOT NULL,
        "reason" varchar(16) NOT NULL,
        "note" text,
        "requested_by" varchar(128),
        "approvals_required" integer NOT NULL DEFAULT 1,
        "status" varchar(20) NOT NULL DEFAULT 'pending_approval',
        "gateway" varchar(32),
        "gateway_refund_id" varchar(128),
        "bank_details" jsonb,
        "utr" varchar(64),
        "executed_at" timestamptz,
        "completed_at" timestamptz,
        "failure_reason" text,
        "attempts" integer NOT NULL DEFAULT 0,
        "books_credit_note_id" varchar(64),
        "recon_settlement_ref" varchar(128),
        "version" integer NOT NULL DEFAULT 1,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_refunds" PRIMARY KEY ("id"),
        CONSTRAINT "fk_refunds_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_refunds_return" FOREIGN KEY ("return_id") REFERENCES "returns" ("id") ON DELETE SET NULL,
        CONSTRAINT "ck_refunds_amount" CHECK ("amount_paise" > 0),
        CONSTRAINT "ck_refunds_source" CHECK ("source" IN ('gateway', 'marketplace', 'bank_transfer', 'store_credit')),
        CONSTRAINT "ck_refunds_status" CHECK ("status" IN ('pending_approval', 'approved', 'rejected',
          'processing', 'completed', 'failed'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_refunds_org_no" ON "refunds" ("organisation_id", "refund_no")`,
    );
    await q.query(
      `CREATE INDEX "ix_refunds_org_status_created" ON "refunds" ("organisation_id", "status", "created_at" DESC)`,
    );
    await q.query(`CREATE INDEX "ix_refunds_order" ON "refunds" ("order_id")`);
    await q.query(`CREATE INDEX "ix_refunds_return" ON "refunds" ("return_id")`);
    await q.query(
      `ALTER TABLE "returns" ADD CONSTRAINT "fk_returns_refund" FOREIGN KEY ("refund_id") REFERENCES "refunds" ("id") ON DELETE SET NULL`,
    );

    await q.query(`
      CREATE TABLE "refund_approvals" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "refund_id" uuid NOT NULL,
        "decision" varchar(10) NOT NULL,
        "by" varchar(128) NOT NULL,
        "note" text,
        "at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_refund_approvals" PRIMARY KEY ("id"),
        CONSTRAINT "fk_refund_approvals_refund" FOREIGN KEY ("refund_id") REFERENCES "refunds" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_refund_approvals_decision" CHECK ("decision" IN ('approved', 'rejected'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_refund_approvals_refund_by" ON "refund_approvals" ("refund_id", "by")`,
    );

    await q.query(`
      CREATE TABLE "refund_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "refund_id" uuid NOT NULL,
        "kind" varchar(16) NOT NULL,
        "summary" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}',
        "at" timestamptz NOT NULL DEFAULT now(),
        "by" varchar(128),
        CONSTRAINT "pk_refund_events" PRIMARY KEY ("id"),
        CONSTRAINT "fk_refund_events_refund" FOREIGN KEY ("refund_id") REFERENCES "refunds" ("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "ix_refund_events_refund" ON "refund_events" ("refund_id", "at")`);

    await q.query(`
      CREATE TABLE "rto_cases" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "awb" varchar(64),
        "courier_account_id" uuid NOT NULL,
        "reason" varchar(40) NOT NULL DEFAULT 'other',
        "initiated_at" timestamptz NOT NULL DEFAULT now(),
        "expected_arrival_date" date NOT NULL,
        "delivered_at" timestamptz,
        "received_at" timestamptz,
        "received_location_id" uuid,
        "disposition" varchar(10),
        "disposition_notes" text,
        "claim_status" varchar(10),
        "claim_raised_at" timestamptz,
        "expected_rto_paise" bigint NOT NULL DEFAULT 0,
        "version" integer NOT NULL DEFAULT 1,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_rto_cases" PRIMARY KEY ("id"),
        CONSTRAINT "fk_rto_cases_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_rto_cases_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_rto_cases_disposition" CHECK ("disposition" IS NULL OR "disposition" IN ('restock', 'scrap', 'missing')),
        CONSTRAINT "ck_rto_cases_claim" CHECK ("claim_status" IS NULL OR "claim_status" IN ('draft', 'raised', 'settled', 'rejected'))
      )`);
    await q.query(`CREATE UNIQUE INDEX "uq_rto_cases_shipment" ON "rto_cases" ("shipment_id")`);
    await q.query(
      `CREATE INDEX "ix_rto_cases_org_received_initiated" ON "rto_cases" ("organisation_id", "received_at" NULLS FIRST, "initiated_at" DESC)`,
    );

    // Customers v2.
    await q.query(`
      ALTER TABLE "customers"
        ADD COLUMN "blocked" boolean NOT NULL DEFAULT false,
        ADD COLUMN "block_scope" varchar(8),
        ADD COLUMN "block_reason" text,
        ADD COLUMN "blocked_at" timestamptz,
        ADD COLUMN "blocked_by" varchar(128),
        ADD COLUMN "whatsapp_consent" boolean,
        ADD COLUMN "email_consent" boolean,
        ADD COLUMN "consent_updated_at" timestamptz,
        ADD COLUMN "returns_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN "credit_balance_paise" bigint NOT NULL DEFAULT 0,
        ADD COLUMN "notes" text,
        ADD COLUMN "merged_into_id" uuid`);
    await q.query(
      `ALTER TABLE "customers" ADD CONSTRAINT "ck_customers_block_scope" CHECK ("block_scope" IS NULL OR "block_scope" IN ('cod', 'all'))`,
    );

    await q.query(`
      CREATE TABLE "customer_credit_entries" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "amount_paise" bigint NOT NULL,
        "kind" varchar(12) NOT NULL,
        "refund_id" uuid,
        "order_id" uuid,
        "note" text,
        "at" timestamptz NOT NULL DEFAULT now(),
        "by" varchar(128),
        CONSTRAINT "pk_customer_credit_entries" PRIMARY KEY ("id"),
        CONSTRAINT "fk_customer_credit_entries_customer" FOREIGN KEY ("customer_id") REFERENCES "customers" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_customer_credit_entries_kind" CHECK ("kind" IN ('refund', 'adjustment', 'used'))
      )`);
    await q.query(
      `CREATE INDEX "ix_customer_credit_entries_customer" ON "customer_credit_entries" ("customer_id", "at")`,
    );

    await q.query(`
      CREATE TABLE "customer_merge_requests" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "survivor_id" uuid NOT NULL,
        "merged_id" uuid NOT NULL,
        "reason" text,
        "status" varchar(10) NOT NULL DEFAULT 'pending',
        "requested_by" varchar(128) NOT NULL,
        "decided_by" varchar(128),
        "decided_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_customer_merge_requests" PRIMARY KEY ("id"),
        CONSTRAINT "fk_customer_merge_requests_survivor" FOREIGN KEY ("survivor_id") REFERENCES "customers" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_customer_merge_requests_merged" FOREIGN KEY ("merged_id") REFERENCES "customers" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_customer_merge_requests_status" CHECK ("status" IN ('pending', 'approved', 'rejected')),
        CONSTRAINT "ck_customer_merge_requests_distinct" CHECK ("survivor_id" <> "merged_id")
      )`);
    await q.query(
      `CREATE INDEX "ix_customer_merge_requests_org_status" ON "customer_merge_requests" ("organisation_id", "status", "created_at" DESC)`,
    );

    await q.query(`
      CREATE TABLE "customer_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "kind" varchar(16) NOT NULL,
        "summary" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}',
        "at" timestamptz NOT NULL DEFAULT now(),
        "by" varchar(128),
        CONSTRAINT "pk_customer_events" PRIMARY KEY ("id"),
        CONSTRAINT "fk_customer_events_customer" FOREIGN KEY ("customer_id") REFERENCES "customers" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_customer_events_customer" ON "customer_events" ("customer_id", "at")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "customer_events"`);
    await q.query(`DROP TABLE IF EXISTS "customer_merge_requests"`);
    await q.query(`DROP TABLE IF EXISTS "customer_credit_entries"`);
    await q.query(`ALTER TABLE "customers" DROP CONSTRAINT IF EXISTS "ck_customers_block_scope"`);
    await q.query(`
      ALTER TABLE "customers"
        DROP COLUMN "merged_into_id",
        DROP COLUMN "notes",
        DROP COLUMN "credit_balance_paise",
        DROP COLUMN "returns_count",
        DROP COLUMN "consent_updated_at",
        DROP COLUMN "email_consent",
        DROP COLUMN "whatsapp_consent",
        DROP COLUMN "blocked_by",
        DROP COLUMN "blocked_at",
        DROP COLUMN "block_reason",
        DROP COLUMN "block_scope",
        DROP COLUMN "blocked"`);
    await q.query(`DROP TABLE IF EXISTS "rto_cases"`);
    await q.query(`ALTER TABLE "returns" DROP CONSTRAINT IF EXISTS "fk_returns_refund"`);
    await q.query(`DROP TABLE IF EXISTS "refund_events"`);
    await q.query(`DROP TABLE IF EXISTS "refund_approvals"`);
    await q.query(`DROP TABLE IF EXISTS "refunds"`);
    await q.query(`ALTER TABLE "shipments" DROP CONSTRAINT IF EXISTS "fk_shipments_return"`);
    await q.query(`DROP TABLE IF EXISTS "return_events"`);
    await q.query(`DROP TABLE IF EXISTS "return_items"`);
    await q.query(`DROP TABLE IF EXISTS "returns"`);
    await q.query(`DROP INDEX IF EXISTS "ix_shipments_org_direction_status"`);
    await q.query(`ALTER TABLE "shipments" DROP CONSTRAINT IF EXISTS "ck_shipments_direction"`);
    await q.query(`ALTER TABLE "shipments" DROP COLUMN "return_id"`);
    await q.query(`ALTER TABLE "shipments" DROP COLUMN "direction"`);
    await q.query(`DROP SEQUENCE IF EXISTS "refund_no_seq"`);
    await q.query(`DROP SEQUENCE IF EXISTS "return_no_seq"`);
  }
}
