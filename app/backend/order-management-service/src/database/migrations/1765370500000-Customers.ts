import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-10: customer parties and their hashed identities (Build Spec 1 §7.5, §14). No raw phone or
 * email is stored here: `value_hash` is HMAC-SHA256 with CUSTOMER_HASH_PEPPER, `masked` is for
 * display. Links `orders.customer_party_id` (added in OrderSpineV2) to `customers`.
 *
 * Existing orders are linked by `npm run backfill:customers` (scripts/backfill-customers.mjs),
 * because the hash needs the runtime pepper, which a migration must not read.
 */
export class Customers1765370500000 implements MigrationInterface {
  name = 'Customers1765370500000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "customers" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "display_name" varchar(255) NOT NULL,
        "first_order_at" timestamptz,
        "last_order_at" timestamptz,
        "orders_count" integer NOT NULL DEFAULT 0,
        "lifetime_value_paise" bigint NOT NULL DEFAULT 0,
        "rto_count" integer NOT NULL DEFAULT 0,
        "tags" text[] NOT NULL DEFAULT '{}',
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_customers" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE INDEX "ix_customers_org_last_order" ON "customers" ("organisation_id", "last_order_at")`,
    );

    await q.query(`
      CREATE TABLE "customer_identities" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "kind" varchar(8) NOT NULL,
        "value_hash" char(64) NOT NULL,
        "masked" varchar(64) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_customer_identities" PRIMARY KEY ("id"),
        CONSTRAINT "ck_customer_identities_kind" CHECK ("kind" IN ('phone', 'email')),
        CONSTRAINT "fk_customer_identities_customer" FOREIGN KEY ("customer_id")
          REFERENCES "customers" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_customer_identities_org_kind_hash" ON "customer_identities" ("organisation_id", "kind", "value_hash")`,
    );
    await q.query(
      `CREATE INDEX "ix_customer_identities_customer" ON "customer_identities" ("customer_id")`,
    );

    // §9 index orders (tenant_id, customer_party_id): the customer record's order list.
    await q.query(
      `CREATE INDEX "ix_orders_org_customer_party" ON "orders" ("organisation_id", "customer_party_id")`,
    );
    await q.query(`
      ALTER TABLE "orders" ADD CONSTRAINT "fk_orders_customer_party" FOREIGN KEY ("customer_party_id")
        REFERENCES "customers" ("id") ON DELETE SET NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "orders" DROP CONSTRAINT "fk_orders_customer_party"`);
    await q.query(`DROP INDEX "ix_orders_org_customer_party"`);
    await q.query(`DROP INDEX "ix_customer_identities_customer"`);
    await q.query(`DROP INDEX "uq_customer_identities_org_kind_hash"`);
    await q.query(`DROP TABLE "customer_identities"`);
    await q.query(`DROP INDEX "ix_customers_org_last_order"`);
    await q.query(`DROP TABLE "customers"`);
  }
}
