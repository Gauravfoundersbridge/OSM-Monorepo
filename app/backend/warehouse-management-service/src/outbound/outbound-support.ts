import { NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Candidate } from '../inventory/allocation/fefo';
import { AlternativeCandidate, BinFacts, SkuFacts, StrategyRule } from './wave-planner';

/** Helpers shared by the P7 outbound services. */

export type OutboundSequence = 'wave_no_seq' | 'picklist_no_seq' | 'count_task_no_seq';

/** Next human document number, e.g. WV-BLR-WH1-1001, PL-BLR-WH1-1004, CT-BLR-WH1-1001. */
export async function nextOutboundNo(
  m: EntityManager,
  sequence: OutboundSequence,
  prefix: string,
  locationCode: string,
): Promise<string> {
  const [{ n }] = await m.query(`SELECT nextval('wms.${sequence}')::int AS n`);
  return `${prefix}-${locationCode}-${n}`;
}

/** Snapshot of one OMS order line on the ready list (`outbound_orders.lines`). */
export interface OrderLineSnapshot {
  orderLineId: string;
  skuId: string;
  skuCode: string;
  qty: number;
  omsSkuId?: string | null;
  omsReservationId?: string | null;
  /** Set when OMS sent a bundle SKU and this is one of its exploded components (P8). */
  bundle?: { skuId: string; skuCode: string; qty: number; perUnit: number } | null;
}

export interface WarehouseRow {
  id: string;
  code: string;
  kind: string;
  strictFefo: boolean;
}

export async function loadWarehouse(
  m: EntityManager,
  organisationId: string,
  locationId: string,
): Promise<WarehouseRow> {
  const [row] = await m.query(
    `SELECT l.id, l.code, l.kind, coalesce(p.strict_fefo, false) AS "strictFefo"
       FROM wms.locations l LEFT JOIN wms.warehouse_profiles p ON p.location_id = l.id
      WHERE l.id = $1 AND l.organisation_id = $2`,
    [locationId, organisationId],
  );
  if (!row) throw new NotFoundException(`Location ${locationId} not found`);
  return row;
}

/**
 * Pickable `available` positions for SKUs at a warehouse: active pickable bins in active
 * sellable zones, not held, and not in a bin locked by an open count task (§7.8). A warehouse
 * with `count_bin_lock` off reconciles counts with moves instead (expected = ledger as of the
 * count), so only short-pick counts lock their bin there.
 */
export async function loadPickCandidates(
  m: EntityManager,
  locationId: string,
  skuIds: string[],
): Promise<Map<string, (AlternativeCandidate & { skuId: string })[]>> {
  const map = new Map<string, (AlternativeCandidate & { skuId: string })[]>();
  if (skuIds.length === 0) return map;
  const rows: (AlternativeCandidate & { skuId: string })[] = await m.query(
    `SELECT i.sku_id AS "skuId", i.bin_id AS "binId", b.code AS "binCode", b.zone_id AS "zoneId",
            i.batch_id AS "batchId", i.qty::float AS qty, bt.expires_on::text AS "expiresOn",
            bt.received_on::text AS "receivedOn", bt.status AS "batchStatus", b.pick_sequence AS "pickSequence",
            z.kind AS "zoneKind", b.status AS "binStatus",
            (b.is_pickable AND z.is_sellable_zone AND z.status = 'active') AS "isPickable"
       FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id JOIN wms.zones z ON z.id = b.zone_id
       LEFT JOIN wms.batches bt ON bt.id = i.batch_id
      WHERE i.location_id = $1 AND i.sku_id = ANY($2) AND i.state = 'available' AND i.qty > 0
        AND NOT wms.position_held(i.organisation_id, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)
        AND NOT EXISTS (SELECT 1 FROM wms.count_tasks ct LEFT JOIN wms.warehouse_profiles wp ON wp.location_id = ct.location_id
                         WHERE ct.bin_id = i.bin_id AND ct.status IN ('open', 'in_progress')
                           AND (ct.source = 'short_pick' OR coalesce(wp.count_bin_lock, true)))
      ORDER BY i.sku_id, b.pick_sequence, b.code`,
    [locationId, skuIds],
  );
  for (const r of rows) map.set(r.skuId, [...(map.get(r.skuId) ?? []), r]);
  return map;
}

export function asCandidates(
  map: Map<string, (AlternativeCandidate & { skuId: string })[]>,
): Map<string, Candidate[]> {
  return map as unknown as Map<string, Candidate[]>;
}

export async function loadSkuFacts(
  m: EntityManager,
  skuIds: string[],
): Promise<Map<string, SkuFacts & { code: string }>> {
  const rows: (SkuFacts & { code: string })[] = await m.query(
    `SELECT id, code, item_class AS "itemClass", category, is_expiry_tracked AS "isExpiryTracked",
            min_shelf_life_days AS "minShelfLifeDays"
       FROM wms.skus WHERE id = ANY($1)`,
    [skuIds],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

export async function loadStrategies(
  m: EntityManager,
  organisationId: string,
  locationId: string,
): Promise<StrategyRule[]> {
  return m.query(
    `SELECT priority, conditions, outcome FROM wms.pick_strategies
      WHERE organisation_id = $1 AND location_id = $2 AND is_active ORDER BY priority`,
    [organisationId, locationId],
  );
}

export async function loadBinFacts(
  m: EntityManager,
  binIds: string[],
): Promise<Map<string, BinFacts & { zoneId: string }>> {
  const rows: (BinFacts & { id: string; zoneId: string })[] = await m.query(
    `SELECT b.id, b.code, b.pick_sequence AS "pickSequence", z.code AS "zoneCode", z.id AS "zoneId",
            z.pick_sequence_start AS "zoneSequence"
       FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id WHERE b.id = ANY($1)`,
    [[...new Set(binIds)]],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/** Rows of an `UPDATE … RETURNING` through TypeORM's query(): pg returns `[rows, count]`. */
export function returnedRows<T>(result: unknown): T[] {
  const r = result as unknown[];
  return (Array.isArray(r[0]) ? r[0] : r) as T[];
}

export const num = (v: unknown): number => (v == null ? 0 : Number(v));
