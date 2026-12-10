import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-04: retry and dead-letter state for the outbox dispatcher, and the idempotent-consumer
 * ledger (Build Spec 1 §12: "every consumer is idempotent on event_id").
 *
 * - `next_attempt_at`: backoff after a failed publish; `dead_at`: given up after 10 attempts.
 * - The pending index now also skips dead rows.
 * - `processed_events`: one row per (event, consumer) already applied.
 */
export class OutboxDispatchAndProcessedEvents1765370300000 implements MigrationInterface {
  name = 'OutboxDispatchAndProcessedEvents1765370300000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "outbox_events"
        ADD COLUMN "next_attempt_at" timestamptz,
        ADD COLUMN "dead_at" timestamptz`);
    await q.query(`DROP INDEX "ix_outbox_events_unpublished"`);
    await q.query(
      `CREATE INDEX "ix_outbox_events_pending" ON "outbox_events" ("occurred_at") WHERE "published_at" IS NULL AND "dead_at" IS NULL`,
    );
    await q.query(
      `CREATE INDEX "ix_outbox_events_dead" ON "outbox_events" ("dead_at") WHERE "dead_at" IS NOT NULL`,
    );

    await q.query(`
      CREATE TABLE "processed_events" (
        "event_id" uuid NOT NULL,
        "consumer" varchar(64) NOT NULL,
        "organisation_id" uuid NOT NULL,
        "processed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_processed_events" PRIMARY KEY ("event_id", "consumer")
      )`);
    await q.query(
      `CREATE INDEX "ix_processed_events_org_processed" ON "processed_events" ("organisation_id", "processed_at")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_processed_events_org_processed"`);
    await q.query(`DROP TABLE "processed_events"`);
    await q.query(`DROP INDEX "ix_outbox_events_dead"`);
    await q.query(`DROP INDEX "ix_outbox_events_pending"`);
    await q.query(
      `CREATE INDEX "ix_outbox_events_unpublished" ON "outbox_events" ("occurred_at") WHERE "published_at" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "outbox_events" DROP COLUMN "dead_at", DROP COLUMN "next_attempt_at"`,
    );
  }
}
