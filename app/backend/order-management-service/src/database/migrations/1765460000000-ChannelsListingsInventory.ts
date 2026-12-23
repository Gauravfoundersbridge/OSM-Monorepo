import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 10 channels (Build Spec 1 §8.1–8.3, §10 ingestion + inventory push, §13; design note 11):
 * channel connections, listings, order links (write-back), sync runs, webhook receipts (replay +
 * idempotency) and the inventory push log.
 */
export class ChannelsListingsInventory1765460000000 implements MigrationInterface {
  name = 'ChannelsListingsInventory1765460000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "channel_connections" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "provider" varchar(16) NOT NULL,
        "name" varchar(120) NOT NULL,
        "store_id" varchar(160),
        "entity_id" uuid,
        "default_location_id" uuid,
        "status" varchar(16) NOT NULL DEFAULT 'active',
        "health" varchar(10) NOT NULL DEFAULT 'unknown',
        "last_error" varchar(500),
        "last_error_at" timestamptz,
        "last_success_at" timestamptz,
        "last_order_sync_at" timestamptz,
        "last_inventory_push_at" timestamptz,
        "auto_confirm" boolean NOT NULL DEFAULT true,
        "fulfilment_default" varchar(8) NOT NULL DEFAULT 'self',
        "settings" jsonb NOT NULL DEFAULT '{}',
        "credentials" text,
        "webhook_secret" text,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_channel_connections" PRIMARY KEY ("id"),
        CONSTRAINT "ck_channel_connections_provider" CHECK ("provider" IN ('shopify', 'amazon', 'flipkart', 'myntra', 'nykaa', 'meesho', 'file', 'sandbox')),
        CONSTRAINT "ck_channel_connections_status" CHECK ("status" IN ('active', 'paused', 'error', 'disconnected')),
        CONSTRAINT "ck_channel_connections_health" CHECK ("health" IN ('unknown', 'ok', 'degraded', 'down')),
        CONSTRAINT "ck_channel_connections_fulfilment" CHECK ("fulfilment_default" IN ('self', 'fba', 'fbf', 'ppmp'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_channel_connections_name" ON "channel_connections" ("organisation_id", lower("name")) WHERE "status" <> 'disconnected'`,
    );

    await q.query(`
      CREATE TABLE "channel_listings" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "connection_id" uuid NOT NULL,
        "channel_sku" varchar(128) NOT NULL,
        "listing_id" varchar(128),
        "title" varchar(255) NOT NULL DEFAULT '',
        "barcode" varchar(64),
        "master_sku" varchar(64),
        "status" varchar(12) NOT NULL DEFAULT 'active',
        "selling_price_paise" bigint,
        "mrp_paise" bigint,
        "buffer" integer,
        "sync_enabled" boolean NOT NULL DEFAULT true,
        "fulfilment_type" varchar(8) NOT NULL DEFAULT 'self',
        "last_pushed_qty" integer,
        "last_pushed_at" timestamptz,
        "last_error" varchar(500),
        "last_error_at" timestamptz,
        "mapped_by" varchar(128),
        "mapped_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_channel_listings" PRIMARY KEY ("id"),
        CONSTRAINT "fk_channel_listings_connection" FOREIGN KEY ("connection_id") REFERENCES "channel_connections" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_channel_listings_status" CHECK ("status" IN ('active', 'inactive', 'suppressed')),
        CONSTRAINT "ck_channel_listings_fulfilment" CHECK ("fulfilment_type" IN ('self', 'fba', 'fbf', 'ppmp')),
        CONSTRAINT "ck_channel_listings_buffer" CHECK ("buffer" IS NULL OR "buffer" >= 0)
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_channel_listings_sku" ON "channel_listings" ("connection_id", "channel_sku")`,
    );
    await q.query(
      `CREATE INDEX "ix_channel_listings_master" ON "channel_listings" ("organisation_id", "master_sku")`,
    );
    await q.query(
      `CREATE INDEX "ix_channel_listings_title_trgm" ON "channel_listings" USING gin ("title" gin_trgm_ops)`,
    );

    await q.query(`
      CREATE TABLE "channel_order_links" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "connection_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "external_id" varchar(128) NOT NULL,
        "external_updated_at" timestamptz,
        "write_back_status" varchar(12) NOT NULL DEFAULT 'none',
        "written_back_awb" varchar(64),
        "write_back_at" timestamptz,
        "write_back_error" varchar(500),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_channel_order_links" PRIMARY KEY ("id"),
        CONSTRAINT "fk_channel_order_links_connection" FOREIGN KEY ("connection_id") REFERENCES "channel_connections" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_channel_order_links_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_channel_order_links_wb" CHECK ("write_back_status" IN ('none', 'pending', 'done', 'failed', 'skipped'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_channel_order_links_external" ON "channel_order_links" ("connection_id", "external_id")`,
    );
    await q.query(
      `CREATE INDEX "ix_channel_order_links_order" ON "channel_order_links" ("order_id")`,
    );

    await q.query(`
      CREATE TABLE "channel_sync_runs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "connection_id" uuid NOT NULL,
        "kind" varchar(16) NOT NULL,
        "started_at" timestamptz NOT NULL DEFAULT now(),
        "finished_at" timestamptz,
        "fetched" integer NOT NULL DEFAULT 0,
        "created" integer NOT NULL DEFAULT 0,
        "updated" integer NOT NULL DEFAULT 0,
        "skipped" integer NOT NULL DEFAULT 0,
        "failed" integer NOT NULL DEFAULT 0,
        "errors" jsonb NOT NULL DEFAULT '[]',
        CONSTRAINT "pk_channel_sync_runs" PRIMARY KEY ("id"),
        CONSTRAINT "fk_channel_sync_runs_connection" FOREIGN KEY ("connection_id") REFERENCES "channel_connections" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_channel_sync_runs_kind" CHECK ("kind" IN ('orders', 'webhook', 'listings', 'inventory', 'upload', 'write_back'))
      )`);
    await q.query(
      `CREATE INDEX "ix_channel_sync_runs_connection" ON "channel_sync_runs" ("connection_id", "started_at" DESC)`,
    );

    await q.query(`
      CREATE TABLE "webhook_receipts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "connection_id" uuid NOT NULL,
        "provider" varchar(16) NOT NULL,
        "external_id" varchar(160) NOT NULL,
        "topic" varchar(64),
        "received_at" timestamptz NOT NULL DEFAULT now(),
        "outcome" varchar(16) NOT NULL DEFAULT 'accepted',
        CONSTRAINT "pk_webhook_receipts" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_webhook_receipts_external" ON "webhook_receipts" ("connection_id", "external_id")`,
    );

    await q.query(`
      CREATE TABLE "inventory_push_log" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "connection_id" uuid NOT NULL,
        "listing_id" uuid NOT NULL,
        "channel_sku" varchar(128) NOT NULL,
        "trigger" varchar(12) NOT NULL,
        "available" integer NOT NULL,
        "buffer" integer NOT NULL,
        "before_qty" integer,
        "after_qty" integer NOT NULL,
        "status" varchar(10) NOT NULL,
        "response" jsonb,
        "pushed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_inventory_push_log" PRIMARY KEY ("id"),
        CONSTRAINT "fk_inventory_push_log_listing" FOREIGN KEY ("listing_id") REFERENCES "channel_listings" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_inventory_push_log_status" CHECK ("status" IN ('pushed', 'failed', 'skipped')),
        CONSTRAINT "ck_inventory_push_log_trigger" CHECK ("trigger" IN ('change', 'hourly', 'manual', 'buffer'))
      )`);
    await q.query(
      `CREATE INDEX "ix_inventory_push_log_connection" ON "inventory_push_log" ("organisation_id", "connection_id", "pushed_at" DESC)`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "inventory_push_log"`);
    await q.query(`DROP TABLE IF EXISTS "webhook_receipts"`);
    await q.query(`DROP TABLE IF EXISTS "channel_sync_runs"`);
    await q.query(`DROP TABLE IF EXISTS "channel_order_links"`);
    await q.query(`DROP TABLE IF EXISTS "channel_listings"`);
    await q.query(`DROP TABLE IF EXISTS "channel_connections"`);
  }
}
