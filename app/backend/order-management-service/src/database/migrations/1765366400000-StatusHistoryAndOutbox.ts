import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-03: status history for orders and order lines (Build Spec 1 §9 `<table>_status_history`:
 * from, to, at, by, reason, source) and the transactional outbox (§12). A status change, its
 * history row and its outbox event are written in the same transaction
 * (docs/order-management/03-phase-1-foundation-and-order-spine.md §5 acceptance 2).
 *
 * Existing orders and lines get one opening history row (from NULL to their current status,
 * source `migration`) so every record has a timeline. No outbox rows are backfilled: those
 * orders were never announced and consumers do not exist yet.
 */
export class StatusHistoryAndOutbox1765366400000 implements MigrationInterface {
  name = 'StatusHistoryAndOutbox1765366400000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "order_status_history" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "from_status" "order_status",
        "to_status" "order_status" NOT NULL,
        "action" varchar(32) NOT NULL,
        "reason_code" varchar(64),
        "note" text,
        "source" varchar(16) NOT NULL,
        "changed_by" varchar(128),
        "request_id" varchar(128),
        "changed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_status_history" PRIMARY KEY ("id"),
        CONSTRAINT "fk_order_status_history_order" FOREIGN KEY ("order_id")
          REFERENCES "orders" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_order_status_history_order" ON "order_status_history" ("order_id", "changed_at")`,
    );

    await q.query(`
      CREATE TABLE "order_line_status_history" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "order_line_id" uuid NOT NULL,
        "from_status" "line_status",
        "to_status" "line_status" NOT NULL,
        "action" varchar(32) NOT NULL,
        "reason_code" varchar(64),
        "source" varchar(16) NOT NULL,
        "changed_by" varchar(128),
        "request_id" varchar(128),
        "changed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_line_status_history" PRIMARY KEY ("id"),
        CONSTRAINT "fk_order_line_status_history_line" FOREIGN KEY ("order_line_id")
          REFERENCES "order_lines" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_order_line_status_history_order" ON "order_line_status_history" ("order_id", "changed_at")`,
    );

    await q.query(`
      CREATE TABLE "outbox_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "event_type" varchar(64) NOT NULL,
        "aggregate_type" varchar(32) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "payload" jsonb NOT NULL,
        "request_id" varchar(128),
        "occurred_at" timestamptz NOT NULL DEFAULT now(),
        "published_at" timestamptz,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        CONSTRAINT "pk_outbox_events" PRIMARY KEY ("id")
      )`);
    // The dispatcher (P1-04) reads only unpublished rows, oldest first.
    await q.query(
      `CREATE INDEX "ix_outbox_events_unpublished" ON "outbox_events" ("occurred_at") WHERE "published_at" IS NULL`,
    );
    await q.query(
      `CREATE INDEX "ix_outbox_events_aggregate" ON "outbox_events" ("aggregate_type", "aggregate_id", "occurred_at")`,
    );

    await q.query(`
      INSERT INTO "order_status_history"
        ("organisation_id", "order_id", "from_status", "to_status", "action", "source", "changed_at")
      SELECT "organisation_id", "id", NULL, "status", 'create', 'migration', "created_at"
      FROM "orders"`);
    await q.query(`
      INSERT INTO "order_line_status_history"
        ("organisation_id", "order_id", "order_line_id", "from_status", "to_status", "action", "source", "changed_at")
      SELECT o."organisation_id", l."order_id", l."id", NULL, l."status", 'create', 'migration', l."created_at"
      FROM "order_lines" l JOIN "orders" o ON o."id" = l."order_id"`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_outbox_events_aggregate"`);
    await q.query(`DROP INDEX "ix_outbox_events_unpublished"`);
    await q.query(`DROP TABLE "outbox_events"`);
    await q.query(`DROP INDEX "ix_order_line_status_history_order"`);
    await q.query(`DROP TABLE "order_line_status_history"`);
    await q.query(`DROP INDEX "ix_order_status_history_order"`);
    await q.query(`DROP TABLE "order_status_history"`);
  }
}
