import { DataSource } from 'typeorm';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import type { AwbPool } from './courier-adapter';

/** Database-backed AWB pool for one courier account (design note 09). */
export class DbAwbPool implements AwbPool {
  constructor(
    private readonly dataSource: DataSource,
    private readonly account: Pick<CourierAccount, 'id' | 'organisationId'>,
  ) {}

  async take(pool: string): Promise<string | null> {
    // SKIP LOCKED: two labels at the same time never get the same AWB.
    const rows = await this.dataSource.query(
      `UPDATE courier_awb_pool SET status = 'used', used_at = now()
        WHERE id = (SELECT id FROM courier_awb_pool
                     WHERE courier_account_id = $1 AND pool = $2 AND status = 'free'
                     ORDER BY fetched_at, awb LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING awb`,
      [this.account.id, pool],
    );
    const list = Array.isArray(rows[0]) ? rows[0] : rows;
    return list[0]?.awb ?? null;
  }

  async add(pool: string, awbs: string[]): Promise<void> {
    if (!awbs.length) return;
    const params: unknown[] = [this.account.organisationId, this.account.id, pool];
    const values = awbs.map((awb) => {
      params.push(awb);
      return `($1, $2, $3, $${params.length})`;
    });
    await this.dataSource.query(
      `INSERT INTO courier_awb_pool (organisation_id, courier_account_id, pool, awb)
       VALUES ${values.join(', ')} ON CONFLICT (courier_account_id, awb) DO NOTHING`,
      params,
    );
  }

  async free(pool: string): Promise<number> {
    const [row] = await this.dataSource.query(
      `SELECT count(*)::int AS n FROM courier_awb_pool WHERE courier_account_id = $1 AND pool = $2 AND status = 'free'`,
      [this.account.id, pool],
    );
    return row?.n ?? 0;
  }
}
