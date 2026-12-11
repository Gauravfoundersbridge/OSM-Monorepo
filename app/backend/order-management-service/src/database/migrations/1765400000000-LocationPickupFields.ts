import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pickup addresses per brand (client answer 11 Dec 2026: each brand gives its own registered
 * warehouse addresses). Adds the pickup contact the courier calls and a default flag; at most one
 * default pickup location per organisation.
 */
export class LocationPickupFields1765400000000 implements MigrationInterface {
  name = 'LocationPickupFields1765400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "locations"
        ADD COLUMN "contact_name" varchar(120),
        ADD COLUMN "contact_phone" varchar(20),
        ADD COLUMN "contact_email" varchar(160),
        ADD COLUMN "is_default" boolean NOT NULL DEFAULT false`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_locations_org_default" ON "locations" ("organisation_id") WHERE "is_default"`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "uq_locations_org_default"`);
    await q.query(`
      ALTER TABLE "locations"
        DROP COLUMN "is_default",
        DROP COLUMN "contact_email",
        DROP COLUMN "contact_phone",
        DROP COLUMN "contact_name"`);
  }
}
