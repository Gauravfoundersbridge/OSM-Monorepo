import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P2-04 / P2-05: courier accounts and versioned rate cards (Build Spec 1 §8.4, §8.5, §9;
 * design note 04 §3). Every table carries organisation_id. `credentials_enc` holds AES-256-GCM
 * ciphertext only. A partial unique index keeps one active rate card per courier account.
 */
export class CourierAccountsAndRateCards1765380000000 implements MigrationInterface {
  name = 'CourierAccountsAndRateCards1765380000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "courier_accounts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "provider" varchar(32) NOT NULL,
        "kind" varchar(16) NOT NULL,
        "parent_account_id" uuid,
        "aggregator_courier_id" varchar(64),
        "connection_id" uuid,
        "label" varchar(100) NOT NULL,
        "entity_id" varchar(64),
        "modes" text[] NOT NULL,
        "services" text[] NOT NULL,
        "label_format" varchar(16) NOT NULL DEFAULT 'thermal_4x6',
        "tracking_method" varchar(16) NOT NULL DEFAULT 'webhook',
        "volumetric_divisor" integer NOT NULL DEFAULT 5000,
        "registered_locations" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "credentials_enc" text,
        "credentials_status" varchar(16) NOT NULL DEFAULT 'missing',
        "last_tested_at" timestamptz,
        "last_test_error" varchar(500),
        "status" varchar(16) NOT NULL DEFAULT 'active',
        "last_label_at" timestamptz,
        "failures_today" integer NOT NULL DEFAULT 0,
        "max_cod_paise" bigint,
        "max_weight_g" integer,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_courier_accounts" PRIMARY KEY ("id"),
        CONSTRAINT "fk_courier_accounts_parent" FOREIGN KEY ("parent_account_id")
          REFERENCES "courier_accounts" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_courier_accounts_kind" CHECK ("kind" IN ('direct', 'aggregator')),
        CONSTRAINT "ck_courier_accounts_status" CHECK ("status" IN ('active', 'paused', 'disabled')),
        CONSTRAINT "ck_courier_accounts_credentials_status"
          CHECK ("credentials_status" IN ('missing', 'untested', 'ok', 'failed', 'inherited')),
        CONSTRAINT "ck_courier_accounts_label_format" CHECK ("label_format" IN ('a4', 'thermal_4x6')),
        CONSTRAINT "ck_courier_accounts_tracking_method"
          CHECK ("tracking_method" IN ('webhook', 'polling')),
        CONSTRAINT "ck_courier_accounts_divisor" CHECK ("volumetric_divisor" > 0)
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_courier_accounts_org_label" ON "courier_accounts" ("organisation_id", "label")`,
    );
    await q.query(
      `CREATE INDEX "ix_courier_accounts_org_status" ON "courier_accounts" ("organisation_id", "status")`,
    );
    await q.query(
      `CREATE INDEX "ix_courier_accounts_parent" ON "courier_accounts" ("parent_account_id") WHERE "parent_account_id" IS NOT NULL`,
    );

    await q.query(`
      CREATE TABLE "rate_cards" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "name" varchar(100) NOT NULL,
        "version" integer NOT NULL,
        "effective_from" date NOT NULL,
        "effective_to" date,
        "zone_scheme" varchar(16) NOT NULL DEFAULT 'standard',
        "volumetric_divisor" integer NOT NULL DEFAULT 5000,
        "fuel_surcharge_pct" numeric(6,3) NOT NULL DEFAULT 0,
        "cod_fee_fixed_paise" bigint NOT NULL DEFAULT 0,
        "cod_fee_pct" numeric(6,3) NOT NULL DEFAULT 0,
        "cod_fee_rule" varchar(8) NOT NULL DEFAULT 'higher',
        "rto_rule" varchar(8) NOT NULL DEFAULT 'same',
        "rto_fixed_paise" bigint NOT NULL DEFAULT 0,
        "reverse_pickup_paise" bigint NOT NULL DEFAULT 0,
        "min_chargeable_g" integer NOT NULL DEFAULT 0,
        "gst_pct" numeric(6,3) NOT NULL DEFAULT 18,
        "status" varchar(16) NOT NULL DEFAULT 'draft',
        "activated_at" timestamptz,
        "row_version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_rate_cards" PRIMARY KEY ("id"),
        CONSTRAINT "fk_rate_cards_account" FOREIGN KEY ("courier_account_id")
          REFERENCES "courier_accounts" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_rate_cards_status" CHECK ("status" IN ('draft', 'active', 'archived')),
        CONSTRAINT "ck_rate_cards_zone_scheme" CHECK ("zone_scheme" IN ('standard', 'custom')),
        CONSTRAINT "ck_rate_cards_cod_fee_rule" CHECK ("cod_fee_rule" IN ('higher', 'fixed', 'pct')),
        CONSTRAINT "ck_rate_cards_rto_rule" CHECK ("rto_rule" IN ('same', 'half', 'fixed')),
        CONSTRAINT "ck_rate_cards_dates"
          CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from")
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_rate_cards_account_version" ON "rate_cards" ("organisation_id", "courier_account_id", "version")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_rate_cards_one_active" ON "rate_cards" ("organisation_id", "courier_account_id") WHERE "status" = 'active'`,
    );
    await q.query(
      `CREATE INDEX "ix_rate_cards_org_status" ON "rate_cards" ("organisation_id", "status")`,
    );

    await q.query(`
      CREATE TABLE "rate_card_slabs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "rate_card_id" uuid NOT NULL,
        "mode" varchar(16) NOT NULL,
        "zone" varchar(32) NOT NULL,
        "slab_from_g" integer NOT NULL,
        "slab_to_g" integer NOT NULL,
        "charge_paise" bigint NOT NULL,
        "additional_per_g" integer,
        "additional_charge_paise" bigint,
        "tat_days" integer,
        CONSTRAINT "pk_rate_card_slabs" PRIMARY KEY ("id"),
        CONSTRAINT "fk_rate_card_slabs_card" FOREIGN KEY ("rate_card_id")
          REFERENCES "rate_cards" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_rate_card_slabs_range" CHECK ("slab_to_g" > "slab_from_g" AND "slab_from_g" >= 0),
        CONSTRAINT "ck_rate_card_slabs_charge" CHECK ("charge_paise" >= 0)
      )`);
    await q.query(`CREATE INDEX "ix_rate_card_slabs_card" ON "rate_card_slabs" ("rate_card_id")`);

    await q.query(`
      CREATE TABLE "zone_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "rate_card_id" uuid NOT NULL,
        "zone" varchar(32) NOT NULL,
        "rule_kind" varchar(16) NOT NULL,
        "priority" integer NOT NULL DEFAULT 0,
        "params" jsonb,
        CONSTRAINT "pk_zone_rules" PRIMARY KEY ("id"),
        CONSTRAINT "fk_zone_rules_card" FOREIGN KEY ("rate_card_id")
          REFERENCES "rate_cards" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_zone_rules_kind" CHECK ("rule_kind" IN
          ('same_city', 'same_state', 'metro_metro', 'roi', 'special_region', 'pincode_list'))
      )`);
    await q.query(`CREATE INDEX "ix_zone_rules_card" ON "zone_rules" ("rate_card_id")`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "zone_rules"`);
    await q.query(`DROP TABLE "rate_card_slabs"`);
    await q.query(`DROP TABLE "rate_cards"`);
    await q.query(`DROP TABLE "courier_accounts"`);
  }
}
