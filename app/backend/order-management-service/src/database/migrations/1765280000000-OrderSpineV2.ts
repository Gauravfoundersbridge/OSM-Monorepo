import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-05: moves orders and order_lines to the Build Spec 1 §9 order model
 * (docs/order-management/03-phase-1-foundation-and-order-spine.md §3):
 * 12 order statuses, money in paise (bigint), line quantities and line status, spec column names,
 * and the new order header fields. Existing rows are converted; `down` restores the G-P4 shape
 * (statuses and payment modes that did not exist then are folded into their nearest old value).
 */
export class OrderSpineV21765280000000 implements MigrationInterface {
  name = 'OrderSpineV21765280000000';

  async up(q: QueryRunner): Promise<void> {
    // --- Order status: 10 old values → 12 spec values -------------------------------------
    await q.query(`
      CREATE TYPE "order_status_v2" AS ENUM (
        'received', 'pending_confirmation', 'confirmed', 'on_hold', 'allocated', 'packed',
        'shipped', 'delivered', 'rto', 'returned', 'completed', 'cancelled'
      )`);
    await q.query(`ALTER TABLE "orders" ALTER COLUMN "status" DROP DEFAULT`);
    await q.query(`
      ALTER TABLE "orders" ALTER COLUMN "status" TYPE "order_status_v2" USING (
        CASE "status"::text
          WHEN 'new' THEN 'received'
          WHEN 'ready_to_ship' THEN 'confirmed'
          WHEN 'courier_assigned' THEN 'allocated'
          WHEN 'pickup_scheduled' THEN 'packed'
          WHEN 'partially_delivered' THEN 'shipped'
          ELSE "status"::text
        END
      )::"order_status_v2"`);
    await q.query(`DROP TYPE "order_status"`);
    await q.query(`ALTER TYPE "order_status_v2" RENAME TO "order_status"`);
    await q.query(`ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'received'`);

    // --- Payment mode gains credit (B2B) and partial ---------------------------------------
    await q.query(`ALTER TABLE "orders" DROP CONSTRAINT "ck_orders_cod_amount"`);
    await q.query(`CREATE TYPE "payment_mode_v2" AS ENUM ('cod', 'prepaid', 'credit', 'partial')`);
    await q.query(`
      ALTER TABLE "orders" ALTER COLUMN "payment_mode" TYPE "payment_mode_v2"
      USING "payment_mode"::text::"payment_mode_v2"`);
    await q.query(`DROP TYPE "payment_mode"`);
    await q.query(`ALTER TYPE "payment_mode_v2" RENAME TO "payment_mode"`);
    await q.query(
      `CREATE TYPE "payment_status" AS ENUM ('pending', 'paid', 'partially_paid', 'refunded')`,
    );
    await q.query(`
      CREATE TYPE "line_status" AS ENUM (
        'open', 'allocated', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'
      )`);

    // --- Spec column names -----------------------------------------------------------------
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "order_number" TO "order_no"`);
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "ordered_at" TO "order_date"`);
    await q.query(
      `ALTER TABLE "orders" RENAME COLUMN "pickup_location_id" TO "ship_from_location_id"`,
    );
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "channel_payload" TO "channel_raw"`);
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "cancellation_reason" TO "cancel_note"`);

    // --- Money to paise ----------------------------------------------------------------------
    const orderMoney: [string, string][] = [
      ['subtotal_amount', 'subtotal_paise'],
      ['discount_amount', 'discount_paise'],
      ['shipping_amount', 'shipping_charged_paise'],
      ['tax_amount', 'tax_paise'],
      ['total_amount', 'total_paise'],
      ['cod_amount', 'cod_to_collect_paise'],
    ];
    for (const [from, to] of orderMoney) {
      await q.query(`ALTER TABLE "orders" ADD "${to}" bigint NOT NULL DEFAULT 0`);
      await q.query(`UPDATE "orders" SET "${to}" = round("${from}" * 100)`);
      await q.query(`ALTER TABLE "orders" DROP COLUMN "${from}"`);
    }

    // --- New order header fields (§9) --------------------------------------------------------
    await q.query(`
      ALTER TABLE "orders"
        ADD "channel_order_no" varchar(128),
        ADD "source" varchar(16) NOT NULL DEFAULT 'manual',
        ADD "payment_status" "payment_status" NOT NULL DEFAULT 'pending',
        ADD "gateway_payment_id" varchar(128),
        ADD "cod_charge_paise" bigint NOT NULL DEFAULT 0,
        ADD "giftwrap_paise" bigint NOT NULL DEFAULT 0,
        ADD "paid_paise" bigint NOT NULL DEFAULT 0,
        ADD "fulfilment_type" varchar(16) NOT NULL DEFAULT 'self',
        ADD "priority" boolean NOT NULL DEFAULT false,
        ADD "is_b2b" boolean NOT NULL DEFAULT false,
        ADD "po_number" varchar(64),
        ADD "po_date" date,
        ADD "payment_terms_days" integer,
        ADD "promise_date" date,
        ADD "process_by" timestamptz,
        ADD "ship_by" timestamptz,
        ADD "risk_score" smallint,
        ADD "risk_band" varchar(8),
        ADD "risk_reasons" jsonb,
        ADD "confirmation_status" varchar(16),
        ADD "hold_reason_code" varchar(64),
        ADD "cancel_reason_code" varchar(64),
        ADD "cancelled_by" varchar(128),
        ADD "parent_order_id" uuid,
        ADD "tags" text[] NOT NULL DEFAULT '{}',
        ADD "exceptions" text[] NOT NULL DEFAULT '{}',
        ADD "customer_note" text,
        ADD "is_gift" boolean NOT NULL DEFAULT false,
        ADD "weight_estimate_g" integer,
        ADD "customer_party_id" uuid,
        ADD "expected_margin_paise" bigint,
        ADD "expected_rule_version" varchar(32),
        ADD "version" integer NOT NULL DEFAULT 1,
        ADD "created_by" varchar(128),
        ADD "updated_by" varchar(128)`);
    await q.query(`
      UPDATE "orders" SET
        "source" = CASE "channel" WHEN 'csv' THEN 'import' WHEN 'api' THEN 'api' ELSE 'manual' END,
        "payment_status" = CASE "payment_mode" WHEN 'prepaid' THEN 'paid' ELSE 'pending' END::"payment_status",
        "paid_paise" = CASE "payment_mode" WHEN 'prepaid' THEN "total_paise" ELSE 0 END,
        "cancel_reason_code" = CASE "status" WHEN 'cancelled' THEN 'other' END`);
    await q.query(`
      ALTER TABLE "orders"
        ADD CONSTRAINT "ck_orders_cod_to_collect" CHECK (
          "cod_to_collect_paise" >= 0
          AND ("payment_mode" IN ('cod', 'partial') OR "cod_to_collect_paise" = 0)
        ),
        ADD CONSTRAINT "ck_orders_total_paise" CHECK ("total_paise" >= 0),
        ADD CONSTRAINT "ck_orders_source" CHECK (
          "source" IN ('channel', 'manual', 'b2b', 'import', 'api')
        ),
        ADD CONSTRAINT "ck_orders_fulfilment_type" CHECK (
          "fulfilment_type" IN ('self', 'fba', 'fbf', 'marketplace')
        )`);
    await q.query(`DROP INDEX "ix_orders_org_status"`);
    await q.query(
      `CREATE INDEX "ix_orders_org_status_date" ON "orders" ("organisation_id", "status", "order_date")`,
    );
    await q.query(`
      CREATE INDEX "ix_orders_org_ship_by" ON "orders" ("organisation_id", "ship_by")
      WHERE "status" IN ('confirmed', 'allocated', 'packed')`);

    // --- Order lines -------------------------------------------------------------------------
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "line_number" TO "line_no"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "name" TO "title_snapshot"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "quantity" TO "qty_ordered"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "weight_grams" TO "weight_g"`);
    await q.query(
      `ALTER TABLE "order_lines" RENAME CONSTRAINT "ck_order_lines_quantity" TO "ck_order_lines_qty_ordered"`,
    );
    await q.query(
      `ALTER TABLE "order_lines" RENAME CONSTRAINT "ck_order_lines_line_number" TO "ck_order_lines_line_no"`,
    );
    await q.query(
      `ALTER INDEX "uq_order_lines_order_line_number" RENAME TO "uq_order_lines_order_line_no"`,
    );
    const lineMoney: [string, string][] = [
      ['unit_price', 'unit_price_paise'],
      ['discount_amount', 'discount_paise'],
      ['tax_amount', 'tax_paise'],
      ['line_total', 'line_total_paise'],
    ];
    for (const [from, to] of lineMoney) {
      await q.query(`ALTER TABLE "order_lines" ADD "${to}" bigint NOT NULL DEFAULT 0`);
      await q.query(`UPDATE "order_lines" SET "${to}" = round("${from}" * 100)`);
      await q.query(`ALTER TABLE "order_lines" DROP COLUMN "${from}"`);
    }
    await q.query(`
      ALTER TABLE "order_lines"
        ADD "sku_id" uuid,
        ADD "channel_sku" varchar(128),
        ADD "listing_id" uuid,
        ADD "status" "line_status" NOT NULL DEFAULT 'open',
        ADD "qty_cancelled" integer NOT NULL DEFAULT 0,
        ADD "qty_allocated" integer NOT NULL DEFAULT 0,
        ADD "qty_packed" integer NOT NULL DEFAULT 0,
        ADD "qty_shipped" integer NOT NULL DEFAULT 0,
        ADD "qty_delivered" integer NOT NULL DEFAULT 0,
        ADD "qty_returned" integer NOT NULL DEFAULT 0,
        ADD "cgst_paise" bigint NOT NULL DEFAULT 0,
        ADD "sgst_paise" bigint NOT NULL DEFAULT 0,
        ADD "igst_paise" bigint NOT NULL DEFAULT 0,
        ADD "cess_paise" bigint NOT NULL DEFAULT 0,
        ADD "bundle_parent_line_id" uuid,
        ADD "reservation_id" uuid,
        ADD "shipment_id" uuid,
        ADD "batch_no" varchar(64)`);
    // Line quantities follow the order's converted status, so lines and order agree.
    await q.query(`
      UPDATE "order_lines" l SET
        "qty_cancelled" = CASE WHEN o."status" = 'cancelled' THEN l."qty_ordered" ELSE 0 END,
        "qty_allocated" = CASE WHEN o."status" IN ('allocated', 'packed', 'shipped', 'delivered', 'rto') THEN l."qty_ordered" ELSE 0 END,
        "qty_packed" = CASE WHEN o."status" IN ('packed', 'shipped', 'delivered', 'rto') THEN l."qty_ordered" ELSE 0 END,
        "qty_shipped" = CASE WHEN o."status" IN ('shipped', 'delivered', 'rto') THEN l."qty_ordered" ELSE 0 END,
        "qty_delivered" = CASE WHEN o."status" = 'delivered' THEN l."qty_ordered" ELSE 0 END,
        "status" = (CASE o."status"
          WHEN 'cancelled' THEN 'cancelled'
          WHEN 'allocated' THEN 'allocated'
          WHEN 'packed' THEN 'packed'
          WHEN 'shipped' THEN 'shipped'
          WHEN 'rto' THEN 'shipped'
          WHEN 'delivered' THEN 'delivered'
          ELSE 'open'
        END)::"line_status"
      FROM "orders" o WHERE o."id" = l."order_id"`);
    await q.query(`
      ALTER TABLE "order_lines" ADD CONSTRAINT "ck_order_lines_qty" CHECK (
        "qty_cancelled" BETWEEN 0 AND "qty_ordered"
        AND "qty_allocated" BETWEEN 0 AND "qty_ordered"
        AND "qty_packed" BETWEEN 0 AND "qty_ordered"
        AND "qty_shipped" BETWEEN 0 AND "qty_ordered"
        AND "qty_delivered" + "qty_returned" BETWEEN 0 AND "qty_ordered"
        AND "qty_delivered" >= 0 AND "qty_returned" >= 0
      )`);
    await q.query(
      `CREATE INDEX "ix_order_lines_sku_id" ON "order_lines" ("sku_id") WHERE "sku_id" IS NOT NULL`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    // --- Order lines back to G-P4 ------------------------------------------------------------
    await q.query(`DROP INDEX "ix_order_lines_sku_id"`);
    await q.query(`ALTER TABLE "order_lines" DROP CONSTRAINT "ck_order_lines_qty"`);
    await q.query(`
      ALTER TABLE "order_lines"
        DROP COLUMN "sku_id", DROP COLUMN "channel_sku", DROP COLUMN "listing_id",
        DROP COLUMN "status", DROP COLUMN "qty_cancelled", DROP COLUMN "qty_allocated",
        DROP COLUMN "qty_packed", DROP COLUMN "qty_shipped", DROP COLUMN "qty_delivered",
        DROP COLUMN "qty_returned", DROP COLUMN "cgst_paise", DROP COLUMN "sgst_paise",
        DROP COLUMN "igst_paise", DROP COLUMN "cess_paise", DROP COLUMN "bundle_parent_line_id",
        DROP COLUMN "reservation_id", DROP COLUMN "shipment_id", DROP COLUMN "batch_no"`);
    const lineMoney: [string, string][] = [
      ['unit_price', 'unit_price_paise'],
      ['discount_amount', 'discount_paise'],
      ['tax_amount', 'tax_paise'],
      ['line_total', 'line_total_paise'],
    ];
    for (const [old, paise] of lineMoney) {
      await q.query(`ALTER TABLE "order_lines" ADD "${old}" numeric(12,2) NOT NULL DEFAULT 0`);
      await q.query(`UPDATE "order_lines" SET "${old}" = "${paise}" / 100.0`);
      await q.query(`ALTER TABLE "order_lines" DROP COLUMN "${paise}"`);
    }
    await q.query(
      `ALTER INDEX "uq_order_lines_order_line_no" RENAME TO "uq_order_lines_order_line_number"`,
    );
    await q.query(
      `ALTER TABLE "order_lines" RENAME CONSTRAINT "ck_order_lines_line_no" TO "ck_order_lines_line_number"`,
    );
    await q.query(
      `ALTER TABLE "order_lines" RENAME CONSTRAINT "ck_order_lines_qty_ordered" TO "ck_order_lines_quantity"`,
    );
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "weight_g" TO "weight_grams"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "qty_ordered" TO "quantity"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "title_snapshot" TO "name"`);
    await q.query(`ALTER TABLE "order_lines" RENAME COLUMN "line_no" TO "line_number"`);

    // --- Orders back to G-P4 -----------------------------------------------------------------
    await q.query(`DROP INDEX "ix_orders_org_ship_by"`);
    await q.query(`DROP INDEX "ix_orders_org_status_date"`);
    await q.query(`CREATE INDEX "ix_orders_org_status" ON "orders" ("organisation_id", "status")`);
    await q.query(`
      ALTER TABLE "orders"
        DROP CONSTRAINT "ck_orders_cod_to_collect", DROP CONSTRAINT "ck_orders_total_paise",
        DROP CONSTRAINT "ck_orders_source", DROP CONSTRAINT "ck_orders_fulfilment_type"`);
    await q.query(`
      ALTER TABLE "orders"
        DROP COLUMN "channel_order_no", DROP COLUMN "source", DROP COLUMN "payment_status",
        DROP COLUMN "gateway_payment_id", DROP COLUMN "cod_charge_paise",
        DROP COLUMN "giftwrap_paise", DROP COLUMN "paid_paise", DROP COLUMN "fulfilment_type",
        DROP COLUMN "priority", DROP COLUMN "is_b2b", DROP COLUMN "po_number",
        DROP COLUMN "po_date", DROP COLUMN "payment_terms_days", DROP COLUMN "promise_date",
        DROP COLUMN "process_by", DROP COLUMN "ship_by", DROP COLUMN "risk_score",
        DROP COLUMN "risk_band", DROP COLUMN "risk_reasons", DROP COLUMN "confirmation_status",
        DROP COLUMN "hold_reason_code", DROP COLUMN "cancel_reason_code",
        DROP COLUMN "cancelled_by", DROP COLUMN "parent_order_id", DROP COLUMN "tags",
        DROP COLUMN "exceptions", DROP COLUMN "customer_note", DROP COLUMN "is_gift",
        DROP COLUMN "weight_estimate_g", DROP COLUMN "customer_party_id",
        DROP COLUMN "expected_margin_paise", DROP COLUMN "expected_rule_version",
        DROP COLUMN "version", DROP COLUMN "created_by", DROP COLUMN "updated_by"`);
    const orderMoney: [string, string][] = [
      ['subtotal_amount', 'subtotal_paise'],
      ['discount_amount', 'discount_paise'],
      ['shipping_amount', 'shipping_charged_paise'],
      ['tax_amount', 'tax_paise'],
      ['total_amount', 'total_paise'],
      ['cod_amount', 'cod_to_collect_paise'],
    ];
    for (const [old, paise] of orderMoney) {
      await q.query(`ALTER TABLE "orders" ADD "${old}" numeric(12,2) NOT NULL DEFAULT 0`);
      await q.query(`UPDATE "orders" SET "${old}" = "${paise}" / 100.0`);
      await q.query(`ALTER TABLE "orders" DROP COLUMN "${paise}"`);
    }
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "cancel_note" TO "cancellation_reason"`);
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "channel_raw" TO "channel_payload"`);
    await q.query(
      `ALTER TABLE "orders" RENAME COLUMN "ship_from_location_id" TO "pickup_location_id"`,
    );
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "order_date" TO "ordered_at"`);
    await q.query(`ALTER TABLE "orders" RENAME COLUMN "order_no" TO "order_number"`);

    await q.query(`DROP TYPE "line_status"`);
    await q.query(`DROP TYPE "payment_status"`);
    await q.query(`CREATE TYPE "payment_mode_v1" AS ENUM ('prepaid', 'cod')`);
    await q.query(`
      ALTER TABLE "orders" ALTER COLUMN "payment_mode" TYPE "payment_mode_v1" USING (
        CASE "payment_mode"::text WHEN 'partial' THEN 'cod' WHEN 'credit' THEN 'prepaid'
          ELSE "payment_mode"::text END
      )::"payment_mode_v1"`);
    await q.query(`DROP TYPE "payment_mode"`);
    await q.query(`ALTER TYPE "payment_mode_v1" RENAME TO "payment_mode"`);
    await q.query(`
      ALTER TABLE "orders" ADD CONSTRAINT "ck_orders_cod_amount" CHECK (
        "cod_amount" >= 0 AND ("payment_mode" = 'cod' OR "cod_amount" = 0)
      )`);

    await q.query(`
      CREATE TYPE "order_status_v1" AS ENUM (
        'new', 'on_hold', 'ready_to_ship', 'courier_assigned', 'pickup_scheduled',
        'shipped', 'partially_delivered', 'delivered', 'rto', 'cancelled'
      )`);
    await q.query(`ALTER TABLE "orders" ALTER COLUMN "status" DROP DEFAULT`);
    await q.query(`
      ALTER TABLE "orders" ALTER COLUMN "status" TYPE "order_status_v1" USING (
        CASE "status"::text
          WHEN 'received' THEN 'new'
          WHEN 'pending_confirmation' THEN 'new'
          WHEN 'confirmed' THEN 'ready_to_ship'
          WHEN 'allocated' THEN 'courier_assigned'
          WHEN 'packed' THEN 'pickup_scheduled'
          WHEN 'returned' THEN 'delivered'
          WHEN 'completed' THEN 'delivered'
          ELSE "status"::text
        END
      )::"order_status_v1"`);
    await q.query(`DROP TYPE "order_status"`);
    await q.query(`ALTER TYPE "order_status_v1" RENAME TO "order_status"`);
    await q.query(`ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'new'`);
  }
}
