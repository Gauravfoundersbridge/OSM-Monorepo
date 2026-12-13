import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  InsufficientStockError,
  InventoryCallOptions,
  InventoryPort,
  Reservation,
  ReserveLine,
  StockLevel,
} from './inventory.port';

/**
 * WMS stand-in (design note 06 "WMS stand-in"): stock and reservations in `wms_stub_stock` and
 * `wms_stub_reservations`. A reservation is a guarded `UPDATE … WHERE on_hand − reserved >= qty`,
 * so two allocations racing for the last unit cannot both win.
 */
@Injectable()
export class StubInventoryAdapter implements InventoryPort {
  constructor(private readonly dataSource: DataSource) {}

  async available(
    organisationId: string,
    skuIds: string[],
    locationIds: string[],
  ): Promise<StockLevel[]> {
    if (!skuIds.length || !locationIds.length) return [];
    const rows = await this.dataSource.query<
      { location_id: string; sku_id: string; available: number }[]
    >(
      `SELECT location_id, sku_id, (on_hand - reserved)::int AS available
         FROM wms_stub_stock
        WHERE organisation_id = $1 AND sku_id = ANY($2) AND location_id = ANY($3)`,
      [organisationId, skuIds, locationIds],
    );
    return rows.map((row) => ({
      locationId: row.location_id,
      skuId: row.sku_id,
      available: Math.max(0, Number(row.available)),
    }));
  }

  async reserve(
    organisationId: string,
    lines: ReserveLine[],
    options: InventoryCallOptions = {},
  ): Promise<Reservation[]> {
    const run = async (manager: EntityManager) => {
      const reservations: Reservation[] = [];
      for (const line of lines) {
        if (line.qty <= 0) continue;
        const [, affected] = (await manager.query(
          `UPDATE wms_stub_stock SET reserved = reserved + $4, updated_at = now()
            WHERE organisation_id = $1 AND location_id = $2 AND sku_id = $3
              AND on_hand - reserved >= $4`,
          [organisationId, line.locationId, line.skuId, line.qty],
        )) as [unknown, number];
        if (!affected) throw new InsufficientStockError(line.locationId, line.skuId);
        const [row] = (await manager.query(
          `INSERT INTO wms_stub_reservations
             (organisation_id, order_line_id, sku_id, location_id, qty)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [organisationId, line.orderLineId, line.skuId, line.locationId, line.qty],
        )) as { id: string }[];
        reservations.push({ ...line, id: row.id });
      }
      return reservations;
    };
    // Inside the caller's transaction a failure rolls back with it; alone, all or nothing.
    return options.manager ? run(options.manager) : this.dataSource.transaction(run);
  }

  async release(
    organisationId: string,
    reservationIds: string[],
    options: InventoryCallOptions = {},
  ): Promise<void> {
    if (!reservationIds.length) return;
    const run = async (manager: EntityManager) => {
      const [released] = (await manager.query(
        `UPDATE wms_stub_reservations SET status = 'released', released_at = now()
          WHERE organisation_id = $1 AND id = ANY($2) AND status = 'reserved'
          RETURNING sku_id, location_id, qty`,
        [organisationId, reservationIds],
      )) as [{ sku_id: string; location_id: string; qty: number }[], number];
      for (const row of released ?? [])
        await manager.query(
          `UPDATE wms_stub_stock SET reserved = GREATEST(reserved - $4, 0), updated_at = now()
            WHERE organisation_id = $1 AND location_id = $2 AND sku_id = $3`,
          [organisationId, row.location_id, row.sku_id, row.qty],
        );
    };
    await (options.manager ? run(options.manager) : this.dataSource.transaction(run));
  }
}
