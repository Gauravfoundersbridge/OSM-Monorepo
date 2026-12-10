import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-07: holds on orders (Build Spec 1 §9 `order_holds`: order_id, reason_code, note, placed_by,
 * placed_at, released_by, released_at; plus the tenant). A hold row is opened by the `hold`
 * transition and closed by `release` (or `cancel`); `orders.hold_reason_code` mirrors the open
 * hold for list filters. At most one open hold per order.
 *
 * Orders already on hold get no backfilled row: none exist before this phase.
 */
export class OrderHolds1765370100000 implements MigrationInterface {
  name = 'OrderHolds1765370100000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "order_holds" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "reason_code" varchar(64) NOT NULL,
        "note" text,
        "placed_by" varchar(128),
        "placed_at" timestamptz NOT NULL DEFAULT now(),
        "released_by" varchar(128),
        "released_at" timestamptz,
        CONSTRAINT "pk_order_holds" PRIMARY KEY ("id"),
        CONSTRAINT "fk_order_holds_order" FOREIGN KEY ("order_id")
          REFERENCES "orders" ("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "ix_order_holds_order" ON "order_holds" ("order_id", "placed_at")`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_order_holds_open" ON "order_holds" ("order_id") WHERE "released_at" IS NULL`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "order_holds"`);
  }
}
