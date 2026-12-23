import { EntityManager } from 'typeorm';

/** P9 document sequences (migration 0010). */
export type P9Sequence =
  | 'return_receipt_no_seq'
  | 'count_plan_no_seq'
  | 'stn_no_seq'
  | 'kitting_no_seq'
  | 'challan_stub_seq'
  | 'eway_stub_seq'
  | 'count_task_no_seq';

/** Next human document number, e.g. RR-BLR-WH1-1001, STN-BLR-WH1-1004, KIT-BLR-WH1-1002. */
export async function nextDocNo(
  m: EntityManager,
  sequence: P9Sequence,
  prefix: string,
  locationCode: string,
): Promise<string> {
  const [{ n }] = await m.query(`SELECT nextval('wms.${sequence}')::bigint::text AS n`);
  return `${prefix}-${locationCode}-${n}`;
}

/** Next raw value of a sequence (stub numbers). */
export async function nextSeq(m: EntityManager, sequence: P9Sequence): Promise<string> {
  const [{ n }] = await m.query(`SELECT nextval('wms.${sequence}')::bigint::text AS n`);
  return n;
}

/** First active bin of a zone kind at a warehouse (returns, QC, damaged, quarantine…). */
export async function zoneBin(
  m: EntityManager,
  locationId: string,
  zoneKind: string,
): Promise<{ binId: string; binCode: string } | null> {
  const [row] = await m.query(
    `SELECT b.id AS "binId", b.code AS "binCode" FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
      WHERE b.location_id = $1 AND z.kind = $2 AND b.status <> 'blocked' AND z.status = 'active'
      ORDER BY b.pick_sequence, b.code LIMIT 1`,
    [locationId, zoneKind],
  );
  return row ?? null;
}

export const num = (v: unknown): number => (v == null ? 0 : Number(v));
