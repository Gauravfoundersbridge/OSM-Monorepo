import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-06: contains-search on the orders list (Build Spec 1 §5.1 "Search … (trigram)") uses
 * `ILIKE '%term%'`, which GIN trigram indexes serve. One index per searched column.
 *
 * `down` drops the indexes only. The `pg_trgm` extension is left installed: it is database-wide,
 * may have existed before this migration, and other tables may come to rely on it.
 */
const COLUMNS = ['order_no', 'channel_order_id', 'customer_name', 'customer_phone'] as const;

export class OrdersTrigramSearch1765370000000 implements MigrationInterface {
  name = 'OrdersTrigramSearch1765370000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    for (const column of COLUMNS) {
      await q.query(
        `CREATE INDEX "ix_orders_${column}_trgm" ON "orders" USING gin ("${column}" gin_trgm_ops)`,
      );
    }
  }

  async down(q: QueryRunner): Promise<void> {
    for (const column of [...COLUMNS].reverse()) {
      await q.query(`DROP INDEX "ix_orders_${column}_trgm"`);
    }
  }
}
