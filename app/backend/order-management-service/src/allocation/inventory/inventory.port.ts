import type { EntityManager } from 'typeorm';

/**
 * How OMS reads and reserves stock (Build Spec 1 §10 `InventoryCommand.reserve`). WMS owns stock;
 * until its API exists the only implementation is `StubInventoryAdapter` over the OMS stand-in
 * tables. A `WmsHttpInventoryAdapter` replaces it later without touching allocation logic.
 */
export const INVENTORY_PORT = Symbol('INVENTORY_PORT');

export interface StockLevel {
  locationId: string;
  skuId: string;
  available: number;
}

export interface ReserveLine {
  orderLineId: string;
  skuId: string;
  locationId: string;
  qty: number;
}

export interface Reservation extends ReserveLine {
  id: string;
}

/** Stock moved between reading and reserving (the allocation retries the next location). */
export class InsufficientStockError extends Error {
  constructor(
    readonly locationId: string,
    readonly skuId: string,
  ) {
    super('Not enough stock left at this location for every line.');
  }
}

export interface InventoryCallOptions {
  /** Run inside the caller's transaction when the adapter can (the stub can; HTTP cannot). */
  manager?: EntityManager;
}

export interface InventoryPort {
  /** Available (on hand − reserved) per location and SKU; missing pairs mean 0. */
  available(organisationId: string, skuIds: string[], locationIds: string[]): Promise<StockLevel[]>;
  /** All or nothing; throws `InsufficientStockError` when any line cannot be held. */
  reserve(
    organisationId: string,
    lines: ReserveLine[],
    options?: InventoryCallOptions,
  ): Promise<Reservation[]>;
  /** Releases reservations still held; unknown or already released ids are ignored. */
  release(
    organisationId: string,
    reservationIds: string[],
    options?: InventoryCallOptions,
  ): Promise<void>;
}
