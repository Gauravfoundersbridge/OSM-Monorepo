import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * WMS migration 0008 (P7-FL-01): the floor app can claim pick lists, so `floor_task_claims`
 * accepts the task kind `pick` (P6 allowed receive, qc and put-away only).
 */
export class AllowPickFloorTasks1797465600000 implements MigrationInterface {
  name = 'AllowPickFloorTasks1797465600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick'))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Pick claims can't exist under the P6 constraint: close them before narrowing it.
    await q.query(`DELETE FROM "wms"."floor_task_claims" WHERE "task_kind" = 'pick'`);
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway'))`);
  }
}
