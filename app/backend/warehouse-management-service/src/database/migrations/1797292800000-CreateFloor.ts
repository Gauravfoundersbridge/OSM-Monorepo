import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const HW_CONNECTIONS = `'browser', 'print_agent', 'web_serial', 'web_bluetooth', 'manual'`;

/**
 * WMS migration 0006 (P6-DB-01; task.md §6.1, §6.4, §7.9): hardware and the floor app.
 *
 * - `printers`, `scales`, `box_presets`, `stations`: station setup (spec §5.4, §13).
 * - `floor_devices`: registered handhelds. Only SHA-256 hashes of the device token and of the
 *   one-time registration code are stored.
 * - `floor_sessions`: shift sessions (8 h, idle lock 10 min) and short-lived supervisor
 *   override tokens, both opaque and hashed. Not in the spec's table list; needed so a
 *   session can be revoked and idle-locked server-side.
 * - `floor_task_claims`: who holds a floor task; one open claim per task, so the first
 *   server-accepted claim wins (§7.9).
 * - `floor_events`: every synced floor event, append-only like the ledger; the
 *   (organisation, client_event_id) key makes replays return the first result.
 * - `user_location_scopes` gains `pin_set_at` (PIN hash / failures / lock exist since 0001).
 */
export class CreateFloor1797292800000 implements MigrationInterface {
  name = 'CreateFloor1797292800000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "wms"."user_location_scopes" ADD COLUMN "pin_set_at" timestamptz`);
    // A floor user has exactly one warehouse (spec): the floor role is never "all locations",
    // and a person holds at most one active floor assignment per tenant. Other roles (e.g. qc
    // at another warehouse) are unaffected.
    await q.query(`
      ALTER TABLE "wms"."user_location_scopes"
        ADD CONSTRAINT "ck_wms_user_location_scopes_floor_location"
        CHECK ("role_code" <> 'floor' OR "location_id" IS NOT NULL)`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_user_location_scopes_one_floor"
        ON "wms"."user_location_scopes" ("organisation_id", "user_id")
        WHERE "role_code" = 'floor' AND "is_active"`);

    // ---- printers
    await q.query(`
      CREATE TABLE "wms"."printers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "code" text,
        "name" text NOT NULL,
        "model" text,
        "kind" text NOT NULL,
        "connection" text NOT NULL DEFAULT 'browser',
        "address" text,
        "protocol" text,
        "status" text NOT NULL DEFAULT 'active',
        "is_certified" boolean NOT NULL DEFAULT false,
        "last_print_at" timestamptz,
        "last_failure_at" timestamptz,
        "last_failure_reason" text,
        ${STD},
        CONSTRAINT "uq_wms_printers_code" UNIQUE ("organisation_id", "location_id", "code"),
        CONSTRAINT "ck_wms_printers_kind" CHECK ("kind" IN ('thermal_4x6_zpl', 'laser_a4')),
        CONSTRAINT "ck_wms_printers_connection" CHECK ("connection" IN (${HW_CONNECTIONS})),
        CONSTRAINT "ck_wms_printers_status" CHECK ("status" IN ('active', 'inactive', 'faulty'))
      )`);

    // ---- scales
    await q.query(`
      CREATE TABLE "wms"."scales" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "code" text,
        "name" text NOT NULL,
        "model" text,
        "connection" text NOT NULL DEFAULT 'manual',
        "address" text,
        "protocol" text NOT NULL DEFAULT 'generic_ascii',
        "unit" text NOT NULL DEFAULT 'g',
        "tolerance_g" int NOT NULL DEFAULT 5,
        "status" text NOT NULL DEFAULT 'active',
        "is_certified" boolean NOT NULL DEFAULT false,
        "last_reading_at" timestamptz,
        ${STD},
        CONSTRAINT "uq_wms_scales_code" UNIQUE ("organisation_id", "location_id", "code"),
        CONSTRAINT "ck_wms_scales_connection" CHECK ("connection" IN (${HW_CONNECTIONS})),
        CONSTRAINT "ck_wms_scales_protocol" CHECK ("protocol" IN ('essae', 'phoenix', 'mettler_basic', 'generic_ascii')),
        CONSTRAINT "ck_wms_scales_unit" CHECK ("unit" IN ('g', 'kg')),
        CONSTRAINT "ck_wms_scales_tolerance" CHECK ("tolerance_g" >= 0),
        CONSTRAINT "ck_wms_scales_status" CHECK ("status" IN ('active', 'inactive', 'faulty'))
      )`);

    // ---- box presets (location_id null = every location)
    await q.query(`
      CREATE TABLE "wms"."box_presets" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid REFERENCES "wms"."locations" ("id"),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "length_mm" int NOT NULL,
        "width_mm" int NOT NULL,
        "height_mm" int NOT NULL,
        "tare_g" int NOT NULL DEFAULT 0,
        "max_weight_g" int,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "uq_wms_box_presets_code" UNIQUE NULLS NOT DISTINCT ("organisation_id", "location_id", "code"),
        CONSTRAINT "ck_wms_box_presets_dims" CHECK (
          "length_mm" > 0 AND "width_mm" > 0 AND "height_mm" > 0 AND "tare_g" >= 0
          AND coalesce("max_weight_g", 1) > 0)
      )`);

    // ---- stations
    await q.query(`
      CREATE TABLE "wms"."stations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "kind" text NOT NULL,
        "zone_id" uuid REFERENCES "wms"."zones" ("id"),
        "printer_id" uuid REFERENCES "wms"."printers" ("id"),
        "document_printer_id" uuid REFERENCES "wms"."printers" ("id"),
        "scale_id" uuid REFERENCES "wms"."scales" ("id"),
        "camera_mode" text NOT NULL DEFAULT 'device',
        "box_set" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "status" text NOT NULL DEFAULT 'active',
        "last_activity_at" timestamptz,
        "last_print_failure_at" timestamptz,
        ${STD},
        CONSTRAINT "uq_wms_stations_code" UNIQUE ("organisation_id", "location_id", "code"),
        CONSTRAINT "ck_wms_stations_kind" CHECK ("kind" IN ('packing', 'receiving')),
        CONSTRAINT "ck_wms_stations_camera" CHECK ("camera_mode" IN ('device', 'usb_webcam')),
        CONSTRAINT "ck_wms_stations_status" CHECK ("status" IN ('active', 'inactive'))
      )`);

    // ---- floor devices
    await q.query(`
      CREATE TABLE "wms"."floor_devices" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "station_id" uuid REFERENCES "wms"."stations" ("id"),
        "label" text NOT NULL,
        "registration_code_hash" text,
        "registration_expires_at" timestamptz,
        "device_token_hash" text,
        "token_rotated_at" timestamptz,
        "previous_token_hash" text,
        "previous_token_expires_at" timestamptz,
        "registered_at" timestamptz,
        "os" text,
        "model" text,
        "app_version" text,
        "battery_pct" int,
        "pending_events" int NOT NULL DEFAULT 0,
        "last_seen_at" timestamptz,
        "last_sync_at" timestamptz,
        "last_user_id" uuid,
        "trusted" boolean NOT NULL DEFAULT true,
        "is_certified" boolean NOT NULL DEFAULT false,
        "revoked_at" timestamptz,
        "revoked_by" uuid,
        "revoke_reason" text,
        ${STD},
        CONSTRAINT "uq_wms_floor_devices_label" UNIQUE ("organisation_id", "location_id", "label"),
        CONSTRAINT "ck_wms_floor_devices_battery" CHECK ("battery_pct" IS NULL OR "battery_pct" BETWEEN 0 AND 100),
        CONSTRAINT "ck_wms_floor_devices_pending" CHECK ("pending_events" >= 0)
      )`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_floor_devices_token" ON "wms"."floor_devices" ("device_token_hash")
        WHERE "device_token_hash" IS NOT NULL`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_floor_devices_prev_token" ON "wms"."floor_devices" ("previous_token_hash")
        WHERE "previous_token_hash" IS NOT NULL`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_floor_devices_regcode" ON "wms"."floor_devices" ("registration_code_hash")
        WHERE "registration_code_hash" IS NOT NULL`);

    // ---- floor sessions (shift + supervisor override)
    await q.query(`
      CREATE TABLE "wms"."floor_sessions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "device_id" uuid NOT NULL REFERENCES "wms"."floor_devices" ("id"),
        "user_id" uuid NOT NULL,
        "kind" text NOT NULL DEFAULT 'shift',
        "parent_session_id" uuid REFERENCES "wms"."floor_sessions" ("id"),
        "permission" text,
        "token_hash" text NOT NULL,
        "issued_at" timestamptz NOT NULL DEFAULT now(),
        "expires_at" timestamptz NOT NULL,
        "last_activity_at" timestamptz NOT NULL DEFAULT now(),
        "ended_at" timestamptz,
        "end_reason" text,
        CONSTRAINT "uq_wms_floor_sessions_token" UNIQUE ("token_hash"),
        CONSTRAINT "ck_wms_floor_sessions_kind" CHECK ("kind" IN ('shift', 'supervisor')),
        CONSTRAINT "ck_wms_floor_sessions_parent" CHECK (("kind" = 'supervisor') = ("parent_session_id" IS NOT NULL))
      )`);
    await q.query(`
      CREATE INDEX "ix_wms_floor_sessions_device" ON "wms"."floor_sessions" ("device_id", "ended_at")`);
    // Sessions are bound to the device (spec §14): at most one open shift per device.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_floor_sessions_open_shift" ON "wms"."floor_sessions" ("device_id")
        WHERE "kind" = 'shift' AND "ended_at" IS NULL`);

    // ---- rate limits for unauthenticated / PIN entry points (fixed window, shared by all
    // service instances). Not in the spec's table list; see nisha-progress P6 decisions.
    await q.query(`
      CREATE TABLE "wms"."floor_rate_limits" (
        "bucket" text PRIMARY KEY,
        "window_started_at" timestamptz NOT NULL,
        "hits" int NOT NULL,
        CONSTRAINT "ck_wms_floor_rate_limits_hits" CHECK ("hits" > 0)
      )`);

    // ---- task claims: one open claim per task (first server-accepted claim wins)
    await q.query(`
      CREATE TABLE "wms"."floor_task_claims" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "task_kind" text NOT NULL,
        "task_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "device_id" uuid NOT NULL REFERENCES "wms"."floor_devices" ("id"),
        "claimed_at" timestamptz NOT NULL DEFAULT now(),
        "released_at" timestamptz,
        "release_reason" text,
        CONSTRAINT "ck_wms_floor_task_claims_kind" CHECK ("task_kind" IN ('receive', 'qc', 'putaway'))
      )`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_floor_task_claims_open" ON "wms"."floor_task_claims" ("task_kind", "task_id")
        WHERE "released_at" IS NULL`);
    await q.query(`
      CREATE INDEX "ix_wms_floor_task_claims_user" ON "wms"."floor_task_claims" ("organisation_id", "user_id")
        WHERE "released_at" IS NULL`);

    // ---- floor events (append-only, like the ledger)
    await q.query(`
      CREATE TABLE "wms"."floor_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "client_event_id" text NOT NULL,
        "device_id" uuid NOT NULL REFERENCES "wms"."floor_devices" ("id"),
        "user_id" uuid NOT NULL,
        "supervisor_user_id" uuid,
        "task_kind" text,
        "task_id" uuid,
        "kind" text NOT NULL,
        "payload" jsonb NOT NULL,
        "occurred_at" timestamptz NOT NULL,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        "result" text NOT NULL,
        "error" text,
        "response" jsonb,
        CONSTRAINT "uq_wms_floor_events_client" UNIQUE ("organisation_id", "client_event_id"),
        CONSTRAINT "ck_wms_floor_events_result" CHECK ("result" IN ('applied', 'rejected')),
        CONSTRAINT "ck_wms_floor_events_client_id" CHECK (length("client_event_id") BETWEEN 10 AND 64)
      )`);
    await q.query(`
      CREATE INDEX "ix_wms_floor_events_device" ON "wms"."floor_events" ("device_id", "received_at")`);
    await q.query(`
      CREATE INDEX "ix_wms_floor_events_task" ON "wms"."floor_events" ("task_kind", "task_id")
        WHERE "task_id" IS NOT NULL`);
    await q.query(`
      CREATE TRIGGER "trg_wms_floor_events_append_only"
        BEFORE UPDATE OR DELETE ON "wms"."floor_events"
        FOR EACH ROW EXECUTE FUNCTION "wms"."reject_mutation"()`);
    await q.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "wms"."floor_events" FROM PUBLIC`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "trg_wms_floor_events_append_only" ON "wms"."floor_events"`);
    for (const table of [
      'floor_rate_limits',
      'floor_events',
      'floor_task_claims',
      'floor_sessions',
      'floor_devices',
      'stations',
      'box_presets',
      'scales',
      'printers',
    ])
      await q.query(`DROP TABLE "wms"."${table}"`);
    await q.query(`DROP INDEX "wms"."uq_wms_user_location_scopes_one_floor"`);
    await q.query(
      `ALTER TABLE "wms"."user_location_scopes" DROP CONSTRAINT "ck_wms_user_location_scopes_floor_location"`,
    );
    await q.query(`ALTER TABLE "wms"."user_location_scopes" DROP COLUMN "pin_set_at"`);
  }
}
