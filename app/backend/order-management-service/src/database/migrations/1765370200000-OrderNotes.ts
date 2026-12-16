import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-08: desk notes on an order (Build Spec 1 §9 `order_notes`: order_id, body, mentions uuid[],
 * attachments uuid[], pinned) plus tenant and author columns.
 *
 * The single free-text `orders.notes` from Sprint 1 is copied into one note per order so it shows
 * on the timeline; the column stays (PATCH /orders/:id still accepts it) until the web stops
 * using it. A partial index backs the Exceptions view (orders with open exception flags, §5.1).
 */
export class OrderNotes1765370200000 implements MigrationInterface {
  name = 'OrderNotes1765370200000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "order_notes" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "body" text NOT NULL,
        "mentions" uuid[] NOT NULL DEFAULT '{}',
        "attachments" uuid[] NOT NULL DEFAULT '{}',
        "pinned" boolean NOT NULL DEFAULT false,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_notes" PRIMARY KEY ("id"),
        CONSTRAINT "fk_order_notes_order" FOREIGN KEY ("order_id")
          REFERENCES "orders" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_order_notes_order" ON "order_notes" ("order_id", "created_at")`,
    );
    await q.query(
      `CREATE INDEX "ix_orders_open_exceptions" ON "orders" ("organisation_id", "order_date" DESC, "id" DESC) WHERE cardinality("exceptions") > 0`,
    );
    await q.query(`
      INSERT INTO "order_notes" ("organisation_id", "order_id", "body", "created_by", "created_at")
      SELECT "organisation_id", "id", "notes", "created_by", "created_at"
      FROM "orders"
      WHERE "notes" IS NOT NULL AND btrim("notes") <> ''`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_orders_open_exceptions"`);
    await q.query(`DROP INDEX "ix_order_notes_order"`);
    await q.query(`DROP TABLE "order_notes"`);
  }
}
