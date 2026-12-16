import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { WmsError } from '../common/errors/wms-error';
import { QcPolicy } from './grn-rules';

/** Helpers shared by the P5 inbound services. */

export interface InboundProfile {
  qcPolicy: QcPolicy;
  tolerancePct: number;
  ageingHours: number;
  photoRequired: boolean;
  receivingBinId: string | null;
}

export async function loadProfile(m: EntityManager, locationId: string): Promise<InboundProfile> {
  const [p] = await m.query(
    `SELECT qc_policy AS "qcPolicy", receipt_excess_tolerance_pct::float AS "tolerancePct",
            putaway_ageing_hours AS "ageingHours", photo_required AS "photoRequired",
            receiving_bin_id AS "receivingBinId"
       FROM wms.warehouse_profiles WHERE location_id = $1`,
    [locationId],
  );
  return (
    p ?? {
      qcPolicy: 'by_item_class',
      tolerancePct: 5,
      ageingHours: 24,
      photoRequired: true,
      receivingBinId: null,
    }
  );
}

/** Warehouse location (inbound happens only at warehouses with bins). */
export async function loadWarehouse(
  m: EntityManager,
  organisationId: string,
  locationId: string,
): Promise<{ id: string; code: string; status: string }> {
  const [row] = await m.query(
    `SELECT id, code, kind, status FROM wms.locations WHERE id = $1 AND organisation_id = $2`,
    [locationId, organisationId],
  );
  if (!row) throw new NotFoundException(`Location ${locationId} not found`);
  if (row.kind !== 'warehouse')
    throw new BadRequestException(`${row.code} is not a warehouse: inbound needs bins`);
  return row;
}

export type InboundSequence = 'expectation_no_seq' | 'grn_no_seq' | 'putaway_task_no_seq';

/** Next human document number, e.g. GRN-BLR-WH1-1007. */
export async function nextInboundNo(
  m: EntityManager,
  sequence: InboundSequence,
  prefix: string,
  locationCode: string,
): Promise<string> {
  const [{ n }] = await m.query(`SELECT nextval('wms.${sequence}')::int AS n`);
  return `${prefix}-${locationCode}-${n}`;
}

/**
 * The receiving (dock) bin: the one asked for, else the warehouse's configured receiving bin,
 * else the first active bin in a receiving zone in walk order.
 */
export async function resolveReceivingBin(
  m: EntityManager,
  locationId: string,
  requested: string | null | undefined,
  profile: InboundProfile,
): Promise<{ id: string; code: string }> {
  const sql = `SELECT b.id, b.code, b.status, b.is_receivable, z.kind AS "zoneKind"
                 FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
                WHERE b.location_id = $1`;
  if (requested) {
    const [bin] = await m.query(`${sql} AND b.id = $2`, [locationId, requested]);
    if (!bin) throw new NotFoundException(`Bin ${requested} is not at this warehouse`);
    if (bin.status === 'blocked') throw new WmsError('BIN_BLOCKED', `Bin ${bin.code} is blocked`);
    if (!bin.is_receivable)
      throw new WmsError('BIN_BLOCKED', `Bin ${bin.code} does not accept receipts`);
    return bin;
  }
  if (profile.receivingBinId) {
    const [bin] = await m.query(`${sql} AND b.id = $2 AND b.status <> 'blocked'`, [
      locationId,
      profile.receivingBinId,
    ]);
    if (bin) return bin;
  }
  const [bin] = await m.query(
    `${sql} AND z.kind = 'receiving' AND z.status = 'active' AND b.status <> 'blocked' AND b.is_receivable
      ORDER BY b.pick_sequence, b.code LIMIT 1`,
    [locationId],
  );
  if (!bin) throw new BadRequestException('This warehouse has no active receiving bin');
  return bin;
}

/** First usable bin in a zone of `kind` (damaged / quarantine staging for QC rejects). */
export async function stagingBin(
  m: EntityManager,
  locationId: string,
  kinds: string[],
): Promise<{ id: string; code: string } | null> {
  const [bin] = await m.query(
    `SELECT b.id, b.code FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
      WHERE b.location_id = $1 AND z.kind = ANY($2) AND z.status = 'active' AND b.status <> 'blocked'
      ORDER BY array_position($2::text[], z.kind), b.pick_sequence, b.code LIMIT 1`,
    [locationId, kinds],
  );
  return bin ?? null;
}

/** Item classes with an active QC checklist (drives the `by_item_class` QC policy). */
export async function checklistClasses(m: EntityManager, organisationId: string) {
  const rows: { item_class: string }[] = await m.query(
    `SELECT DISTINCT item_class FROM wms.qc_checklists WHERE organisation_id = $1 AND is_active`,
    [organisationId],
  );
  return rows.map((r) => r.item_class);
}

/** Every file id must exist for this tenant (photos attached to QC or damage). */
export async function assertFiles(m: EntityManager, organisationId: string, ids: string[]) {
  if (ids.length === 0) return;
  const [{ n }] = await m.query(
    `SELECT count(*)::int AS n FROM wms.files WHERE organisation_id = $1 AND id = ANY($2)`,
    [organisationId, ids],
  );
  if (n !== new Set(ids).size) throw new BadRequestException('One or more photos were not found');
}

export const num = (v: unknown): number => (v == null ? 0 : Number(v));

/** Rows of an `UPDATE … RETURNING` through TypeORM's query(): pg returns `[rows, count]`. */
export function updatedRows<T>(result: unknown): T[] {
  const r = result as unknown[];
  return (Array.isArray(r[0]) ? r[0] : r) as T[];
}
