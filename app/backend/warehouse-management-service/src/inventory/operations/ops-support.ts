import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxService } from '../../outbox/outbox.service';

/** Helpers shared by the P4 operation services (holds, adjustments, moves, batch control). */

export interface LocationRow {
  id: string;
  code: string;
  kind: 'warehouse' | 'owned_not_controlled' | 'in_transit';
  status: string;
}

export async function loadLocation(
  m: EntityManager,
  organisationId: string,
  locationId: string,
): Promise<LocationRow> {
  const [row] = await m.query(
    `SELECT id, code, kind, status FROM wms.locations WHERE id = $1 AND organisation_id = $2`,
    [locationId, organisationId],
  );
  if (!row) throw new NotFoundException(`Location ${locationId} not found`);
  return row;
}

/** Validates an active reason code of one of `kinds`; returns its label. */
export async function requireReason(
  m: EntityManager,
  organisationId: string,
  kinds: string[],
  code: string,
): Promise<string> {
  const [row] = await m.query(
    `SELECT label FROM wms.reason_codes WHERE organisation_id = $1 AND kind = ANY($2) AND code = $3 AND is_active`,
    [organisationId, kinds, code],
  );
  if (!row)
    throw new BadRequestException(`Unknown or inactive reason code "${code}" (${kinds.join('/')})`);
  return row.label;
}

/**
 * Recomputes the stock summary for each SKU at a location and announces the change, so the
 * OMS stops (or resumes) selling straight away (task.md §7.5 "channel push").
 */
export async function refreshAndAnnounce(
  m: EntityManager,
  outbox: OutboxService,
  organisationId: string,
  locationId: string,
  skuIds: string[],
  cause: { reasonCode: string; documentKind: string; documentId: string },
): Promise<void> {
  const unique = [...new Set(skuIds)].sort();
  if (unique.length === 0) return;
  for (const skuId of unique)
    await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
      organisationId,
      locationId,
      skuId,
    ]);
  await outbox.enqueue(m, {
    organisationId,
    eventType: 'wms.stock.changed',
    aggregateKind: 'location',
    aggregateId: locationId,
    payload: { ...cause, skuIds: unique },
  });
}

/** Next human document number, e.g. ADJ-BLR-WH1-1042 (sequence per document type). */
export async function nextDocumentNo(
  m: EntityManager,
  sequence: 'adjustment_no_seq' | 'move_task_no_seq',
  prefix: string,
  locationCode: string,
): Promise<string> {
  const [{ n }] = await m.query(`SELECT nextval('wms.${sequence}')::int AS n`);
  return `${prefix}-${locationCode}-${n}`;
}

/** SQL predicate: inventory_items row `i` is covered by hold `h` (mirrors wms.position_held). */
export const HOLD_COVERS_ITEM = `(h.location_id IS NULL OR i.location_id = h.location_id) AND (
  (h.scope_kind = 'item' AND i.id = h.scope_id) OR (h.scope_kind = 'bin' AND i.bin_id = h.scope_id)
  OR (h.scope_kind = 'batch' AND i.batch_id = h.scope_id) OR (h.scope_kind = 'sku' AND i.sku_id = h.scope_id))`;

/** Actor display name for list rows (user_location_scopes is the local user directory). */
export const userName = (column: string): string =>
  `(SELECT x.display_name FROM wms.user_location_scopes x WHERE x.user_id = ${column} LIMIT 1)`;
