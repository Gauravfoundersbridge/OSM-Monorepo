import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 3 + 4 (Build Spec 1 §6.2–6.5, §9): shipments with packages and items, stored files
 * (labels, manifests, POD), manifests, pickups, shipment status history, tracking events,
 * customer notifications and the branded tracking page settings.
 *
 * Deviation from §9: `shipment_tracking_events` is a plain table (not partitioned by month) in
 * v1; the unique key (shipment_id, courier_status_code, event_at) matches the spec.
 */
export class ShippingCoreAndTracking1765390000000 implements MigrationInterface {
  name = 'ShippingCoreAndTracking1765390000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SEQUENCE IF NOT EXISTS "shipment_no_seq" START 100001`);
    await q.query(`CREATE SEQUENCE IF NOT EXISTS "manifest_no_seq" START 5001`);

    await q.query(`
      CREATE TABLE "shipping_files" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "kind" varchar(24) NOT NULL,
        "content_type" varchar(64) NOT NULL,
        "filename" varchar(160) NOT NULL,
        "size_bytes" integer NOT NULL,
        "content" bytea NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_shipping_files" PRIMARY KEY ("id"),
        CONSTRAINT "ck_shipping_files_kind" CHECK ("kind" IN ('label_pdf', 'label_zpl', 'label_bulk_pdf', 'manifest_pdf', 'invoice_pdf', 'pod'))
      )`);

    await q.query(`
      CREATE TABLE "manifests" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "manifest_no" varchar(32) NOT NULL,
        "location_id" uuid NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "pickup_date" date NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'open',
        "shipment_count" integer NOT NULL DEFAULT 0,
        "document_file_id" uuid,
        "courier_manifest_id" varchar(64),
        "pickup_id" uuid,
        "closed_by" varchar(128),
        "closed_at" timestamptz,
        "picked_up_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_manifests" PRIMARY KEY ("id"),
        CONSTRAINT "ck_manifests_status" CHECK ("status" IN ('open', 'closed', 'picked_up', 'partial')),
        CONSTRAINT "fk_manifests_courier_account" FOREIGN KEY ("courier_account_id") REFERENCES "courier_accounts" ("id"),
        CONSTRAINT "fk_manifests_location" FOREIGN KEY ("location_id") REFERENCES "locations" ("id"),
        CONSTRAINT "fk_manifests_document" FOREIGN KEY ("document_file_id") REFERENCES "shipping_files" ("id") ON DELETE SET NULL
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_manifests_org_no" ON "manifests" ("organisation_id", "manifest_no")`,
    );
    // One open manifest per location per courier per pickup date (§6.4).
    await q.query(
      `CREATE UNIQUE INDEX "uq_manifests_one_open" ON "manifests" ("organisation_id", "location_id", "courier_account_id", "pickup_date") WHERE "status" = 'open'`,
    );

    await q.query(`
      CREATE TABLE "pickups" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "pickup_date" date NOT NULL,
        "slot" varchar(32),
        "expected_count" integer NOT NULL DEFAULT 0,
        "picked_count" integer NOT NULL DEFAULT 0,
        "courier_pickup_id" varchar(64),
        "status" varchar(16) NOT NULL DEFAULT 'requested',
        "failure_reason" varchar(255),
        "requested_at" timestamptz NOT NULL DEFAULT now(),
        "requested_by" varchar(128),
        "completed_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_pickups" PRIMARY KEY ("id"),
        CONSTRAINT "ck_pickups_status" CHECK ("status" IN ('requested', 'scheduled', 'completed', 'partial', 'missed', 'failed', 'cancelled')),
        CONSTRAINT "fk_pickups_courier_account" FOREIGN KEY ("courier_account_id") REFERENCES "courier_accounts" ("id"),
        CONSTRAINT "fk_pickups_location" FOREIGN KEY ("location_id") REFERENCES "locations" ("id")
      )`);
    await q.query(
      `CREATE INDEX "ix_pickups_org_date" ON "pickups" ("organisation_id", "pickup_date")`,
    );
    await q.query(
      `ALTER TABLE "manifests" ADD CONSTRAINT "fk_manifests_pickup" FOREIGN KEY ("pickup_id") REFERENCES "pickups" ("id") ON DELETE SET NULL`,
    );

    await q.query(`
      CREATE TABLE "shipments" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "shipment_no" varchar(32) NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "courier_code" varchar(32) NOT NULL,
        "sub_courier" varchar(64),
        "mode" varchar(16) NOT NULL,
        "awb" varchar(64),
        "status" varchar(24) NOT NULL DEFAULT 'created',
        "status_changed_at" timestamptz NOT NULL DEFAULT now(),
        "payment_mode" varchar(16) NOT NULL,
        "cod_amount_paise" bigint NOT NULL DEFAULT 0,
        "declared_value_paise" bigint NOT NULL DEFAULT 0,
        "ship_from_location_id" uuid NOT NULL,
        "ship_to_address" jsonb NOT NULL,
        "destination_pincode" char(6) NOT NULL,
        "destination_city" varchar(100),
        "destination_state" varchar(100),
        "label_file_id" uuid,
        "label_zpl_file_id" uuid,
        "label_generated_at" timestamptz,
        "label_error" varchar(500),
        "manifest_id" uuid,
        "pickup_id" uuid,
        "routing_code" varchar(32),
        "invoice_no" varchar(40),
        "invoice_date" date,
        "expected_pickup_at" timestamptz,
        "picked_up_at" timestamptz,
        "promised_delivery_date" date,
        "expected_delivery_date" date,
        "delivered_at" timestamptz,
        "pod" jsonb,
        "attempts" integer NOT NULL DEFAULT 0,
        "is_delayed" boolean NOT NULL DEFAULT false,
        "is_stuck" boolean NOT NULL DEFAULT false,
        "last_event_at" timestamptz,
        "last_event_status" varchar(120),
        "last_event_location" varchar(120),
        "last_polled_at" timestamptz,
        "rto_initiated_at" timestamptz,
        "rto_delivered_at" timestamptz,
        "expected_freight_paise" bigint NOT NULL DEFAULT 0,
        "expected_cod_fee_paise" bigint NOT NULL DEFAULT 0,
        "expected_fuel_paise" bigint NOT NULL DEFAULT 0,
        "expected_gst_paise" bigint NOT NULL DEFAULT 0,
        "expected_rto_paise" bigint NOT NULL DEFAULT 0,
        "rate_card_version_id" uuid,
        "zone" varchar(8),
        "tat_days" integer,
        "chargeable_weight_g" integer NOT NULL DEFAULT 0,
        "declared_weight_g" integer NOT NULL DEFAULT 0,
        "packed_weight_g" integer,
        "weight_variance_flag" boolean NOT NULL DEFAULT false,
        "cancel_reason" varchar(255),
        "cancelled_at" timestamptz,
        "replaced_by_shipment_id" uuid,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_shipments" PRIMARY KEY ("id"),
        CONSTRAINT "ck_shipments_status" CHECK ("status" IN ('created', 'label_generated', 'manifested', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'ndr', 'rto_initiated', 'rto_in_transit', 'rto_delivered', 'lost', 'damaged', 'cancelled')),
        CONSTRAINT "ck_shipments_mode" CHECK ("mode" IN ('surface', 'air', 'express')),
        CONSTRAINT "ck_shipments_cod" CHECK ("cod_amount_paise" >= 0),
        CONSTRAINT "fk_shipments_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id"),
        CONSTRAINT "fk_shipments_courier_account" FOREIGN KEY ("courier_account_id") REFERENCES "courier_accounts" ("id"),
        CONSTRAINT "fk_shipments_location" FOREIGN KEY ("ship_from_location_id") REFERENCES "locations" ("id"),
        CONSTRAINT "fk_shipments_manifest" FOREIGN KEY ("manifest_id") REFERENCES "manifests" ("id") ON DELETE SET NULL,
        CONSTRAINT "fk_shipments_pickup" FOREIGN KEY ("pickup_id") REFERENCES "pickups" ("id") ON DELETE SET NULL,
        CONSTRAINT "fk_shipments_label_file" FOREIGN KEY ("label_file_id") REFERENCES "shipping_files" ("id") ON DELETE SET NULL,
        CONSTRAINT "fk_shipments_label_zpl_file" FOREIGN KEY ("label_zpl_file_id") REFERENCES "shipping_files" ("id") ON DELETE SET NULL
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_shipments_org_awb" ON "shipments" ("organisation_id", "awb") WHERE "awb" IS NOT NULL`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_shipments_org_no" ON "shipments" ("organisation_id", "shipment_no")`,
    );
    await q.query(
      `CREATE INDEX "ix_shipments_org_status_event" ON "shipments" ("organisation_id", "status", "last_event_at")`,
    );
    await q.query(
      `CREATE INDEX "ix_shipments_org_order" ON "shipments" ("organisation_id", "order_id")`,
    );
    await q.query(
      `CREATE INDEX "ix_shipments_org_created" ON "shipments" ("organisation_id", "created_at" DESC)`,
    );
    await q.query(
      `CREATE INDEX "ix_shipments_awb_trgm" ON "shipments" USING gin ("awb" gin_trgm_ops)`,
    );

    await q.query(`
      CREATE TABLE "shipment_packages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "package_no" integer NOT NULL,
        "length_mm" integer NOT NULL,
        "width_mm" integer NOT NULL,
        "height_mm" integer NOT NULL,
        "declared_weight_g" integer NOT NULL,
        "packed_weight_g" integer,
        "volumetric_weight_g" integer NOT NULL,
        "box_preset_id" varchar(64),
        "photo_file_ids" uuid[] NOT NULL DEFAULT '{}',
        "wms_package_id" varchar(64),
        "contents" varchar(255),
        CONSTRAINT "pk_shipment_packages" PRIMARY KEY ("id"),
        CONSTRAINT "fk_shipment_packages_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_shipment_packages_no" ON "shipment_packages" ("shipment_id", "package_no")`,
    );

    await q.query(`
      CREATE TABLE "shipment_items" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "package_id" uuid,
        "order_line_id" uuid NOT NULL,
        "qty" integer NOT NULL,
        "batch_no" varchar(64),
        CONSTRAINT "pk_shipment_items" PRIMARY KEY ("id"),
        CONSTRAINT "ck_shipment_items_qty" CHECK ("qty" > 0),
        CONSTRAINT "fk_shipment_items_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_shipment_items_package" FOREIGN KEY ("package_id") REFERENCES "shipment_packages" ("id") ON DELETE SET NULL,
        CONSTRAINT "fk_shipment_items_line" FOREIGN KEY ("order_line_id") REFERENCES "order_lines" ("id")
      )`);
    await q.query(`CREATE INDEX "ix_shipment_items_shipment" ON "shipment_items" ("shipment_id")`);

    await q.query(`
      CREATE TABLE "manifest_items" (
        "manifest_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "organisation_id" uuid NOT NULL,
        "scanned_at" timestamptz,
        "added_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_manifest_items" PRIMARY KEY ("manifest_id", "shipment_id"),
        CONSTRAINT "fk_manifest_items_manifest" FOREIGN KEY ("manifest_id") REFERENCES "manifests" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_manifest_items_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);

    await q.query(`
      CREATE TABLE "shipment_status_history" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "from_status" varchar(24),
        "to_status" varchar(24) NOT NULL,
        "action" varchar(32) NOT NULL,
        "source" varchar(16) NOT NULL,
        "reason_code" varchar(64),
        "note" varchar(500),
        "changed_by" varchar(128),
        "request_id" varchar(64),
        "changed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_shipment_status_history" PRIMARY KEY ("id"),
        CONSTRAINT "fk_shipment_status_history_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_shipment_status_history_shipment" ON "shipment_status_history" ("shipment_id", "changed_at")`,
    );

    await q.query(`
      CREATE TABLE "shipment_tracking_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "awb" varchar(64) NOT NULL,
        "courier_status_code" varchar(64) NOT NULL,
        "courier_status_text" varchar(255),
        "mapped_status" varchar(24),
        "clickpost_status_code" integer,
        "ndr_reason" varchar(64),
        "location" varchar(120),
        "event_at" timestamptz NOT NULL,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        "source" varchar(16) NOT NULL,
        "raw" jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT "pk_shipment_tracking_events" PRIMARY KEY ("id"),
        CONSTRAINT "ck_shipment_tracking_events_source" CHECK ("source" IN ('webhook', 'poll', 'manual', 'simulator')),
        CONSTRAINT "fk_shipment_tracking_events_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_shipment_tracking_events_dedupe" ON "shipment_tracking_events" ("shipment_id", "courier_status_code", "event_at")`,
    );
    await q.query(
      `CREATE INDEX "ix_shipment_tracking_events_shipment_at" ON "shipment_tracking_events" ("shipment_id", "event_at")`,
    );

    await q.query(`
      CREATE TABLE "shipment_notifications" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "shipment_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "trigger" varchar(24) NOT NULL,
        "channel" varchar(16) NOT NULL,
        "recipient_masked" varchar(120),
        "template" varchar(64) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'queued',
        "skip_reason" varchar(120),
        "error" varchar(500),
        "provider_message_id" varchar(120),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "sent_at" timestamptz,
        CONSTRAINT "pk_shipment_notifications" PRIMARY KEY ("id"),
        CONSTRAINT "ck_shipment_notifications_trigger" CHECK ("trigger" IN ('shipped', 'out_for_delivery', 'delivered', 'ndr', 'rto', 'delayed')),
        CONSTRAINT "ck_shipment_notifications_channel" CHECK ("channel" IN ('whatsapp', 'email', 'sms')),
        CONSTRAINT "ck_shipment_notifications_status" CHECK ("status" IN ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped')),
        CONSTRAINT "fk_shipment_notifications_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);
    // One message per shipment, trigger and channel (idempotent on event replay).
    await q.query(
      `CREATE UNIQUE INDEX "uq_shipment_notifications_once" ON "shipment_notifications" ("shipment_id", "trigger", "channel")`,
    );

    await q.query(`
      CREATE TABLE "tracking_page_settings" (
        "organisation_id" uuid NOT NULL,
        "slug" varchar(64) NOT NULL,
        "brand_name" varchar(120) NOT NULL,
        "logo_url" varchar(500),
        "primary_color" varchar(16) NOT NULL DEFAULT '#2563eb',
        "support_email" varchar(160),
        "support_phone" varchar(32),
        "help_url" varchar(500),
        "notify_whatsapp" boolean NOT NULL DEFAULT true,
        "notify_email" boolean NOT NULL DEFAULT true,
        "notify_sms" boolean NOT NULL DEFAULT false,
        "stuck_after_hours" integer NOT NULL DEFAULT 48,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_tracking_page_settings" PRIMARY KEY ("organisation_id")
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_tracking_page_settings_slug" ON "tracking_page_settings" ("slug")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "tracking_page_settings"`);
    await q.query(`DROP TABLE "shipment_notifications"`);
    await q.query(`DROP TABLE "shipment_tracking_events"`);
    await q.query(`DROP TABLE "shipment_status_history"`);
    await q.query(`DROP TABLE "manifest_items"`);
    await q.query(`DROP TABLE "shipment_items"`);
    await q.query(`DROP TABLE "shipment_packages"`);
    await q.query(`DROP TABLE "shipments"`);
    await q.query(`ALTER TABLE "manifests" DROP CONSTRAINT "fk_manifests_pickup"`);
    await q.query(`DROP TABLE "pickups"`);
    await q.query(`DROP TABLE "manifests"`);
    await q.query(`DROP TABLE "shipping_files"`);
    await q.query(`DROP SEQUENCE "manifest_no_seq"`);
    await q.query(`DROP SEQUENCE "shipment_no_seq"`);
  }
}
