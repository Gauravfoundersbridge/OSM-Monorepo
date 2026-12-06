import { MigrationInterface, QueryRunner } from 'typeorm';

/** G-P4: orders and order_lines tables (docs/order-management/01-entities-and-statuses.md). */
export class CreateOrdersAndOrderLines1765008000000 implements MigrationInterface {
  name = 'CreateOrdersAndOrderLines1765008000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "order_status" AS ENUM (
        'new', 'on_hold', 'ready_to_ship', 'courier_assigned', 'pickup_scheduled',
        'shipped', 'partially_delivered', 'delivered', 'rto', 'cancelled'
      )`);
    await queryRunner.query(`CREATE TYPE "payment_mode" AS ENUM ('prepaid', 'cod')`);
    await queryRunner.query(`
      CREATE TABLE "orders" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_number" varchar(64) NOT NULL,
        "channel" varchar(32) NOT NULL,
        "channel_order_id" varchar(128),
        "status" "order_status" NOT NULL DEFAULT 'new',
        "payment_mode" "payment_mode" NOT NULL,
        "currency" char(3) NOT NULL DEFAULT 'INR',
        "subtotal_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "shipping_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "discount_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "tax_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "total_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "cod_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "customer_name" varchar(255) NOT NULL,
        "customer_phone" varchar(20) NOT NULL,
        "customer_email" varchar(255),
        "shipping_address" jsonb NOT NULL,
        "billing_address" jsonb,
        "pickup_location_id" uuid,
        "ordered_at" timestamptz NOT NULL,
        "cancelled_at" timestamptz,
        "cancellation_reason" text,
        "channel_payload" jsonb,
        "notes" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_orders" PRIMARY KEY ("id"),
        CONSTRAINT "ck_orders_cod_amount" CHECK (
          "cod_amount" >= 0 AND ("payment_mode" = 'cod' OR "cod_amount" = 0)
        )
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_orders_org_channel_number" ON "orders" ("organisation_id", "channel", "order_number")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_orders_org_channel_order_id" ON "orders" ("organisation_id", "channel", "channel_order_id") WHERE "channel_order_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_org_status" ON "orders" ("organisation_id", "status")`,
    );
    await queryRunner.query(`
      CREATE TABLE "order_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "order_id" uuid NOT NULL,
        "line_number" integer NOT NULL,
        "sku" varchar(64) NOT NULL,
        "name" varchar(255) NOT NULL,
        "hsn_code" varchar(16),
        "quantity" integer NOT NULL,
        "unit_price" numeric(12,2) NOT NULL DEFAULT 0,
        "discount_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "tax_rate" numeric(5,2) NOT NULL DEFAULT 0,
        "tax_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "line_total" numeric(12,2) NOT NULL DEFAULT 0,
        "weight_grams" integer,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_lines" PRIMARY KEY ("id"),
        CONSTRAINT "fk_order_lines_order" FOREIGN KEY ("order_id")
          REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_order_lines_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "ck_order_lines_line_number" CHECK ("line_number" > 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_order_lines_order_line_number" ON "order_lines" ("order_id", "line_number")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_order_lines_sku" ON "order_lines" ("sku")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "order_lines"`);
    await queryRunner.query(`DROP TABLE "orders"`);
    await queryRunner.query(`DROP TYPE "payment_mode"`);
    await queryRunner.query(`DROP TYPE "order_status"`);
  }
}
