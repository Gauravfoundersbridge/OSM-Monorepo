import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { WmsTransferEventPayload, WmsTransferStatus } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { Ctx } from '../common/request-context';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { spreadReceipt, statusAfterReceipt } from './transfer-rules';

/**
 * Stock in transit (task.md §7.8): it left the source at dispatch and sits as `dispatched` at
 * the virtual IN-TRANSIT location, owned by the source. These helpers take it out again —
 * on receipt (GRN at a warehouse, or straight in at an owned-not-controlled location) and on
 * a dispute resolution. Kept free of Nest DI so GrnsService can call it inside its own
 * receipt transaction without a module cycle.
 */

export interface TransitDeps {
  ledger: LedgerService;
  outbox: OutboxService;
  audit: AuditService;
}

export interface TransferRow {
  id: string;
  stn_no: string;
  from_location_id: string;
  to_location_id: string;
  status: WmsTransferStatus;
  expected_days: number;
  value_paise: string;
  approval_required: boolean;
  challan_no: string | null;
  eway_bill_no: string | null;
  vehicle_no: string | null;
  expectation_id: string | null;
  dispatched_at: Date | null;
  version: number;
}

export interface PickRow {
  id: string;
  line_id: string;
  sku_id: string;
  batch_id: string | null;
  bin_id: string | null;
  reservation_id: string | null;
  qty: number;
  dispatched_qty: number;
  received_qty: number;
  resolved_qty: number;
  unit_cost_paise: string | null;
}

export async function inTransitLocation(m: EntityManager, organisationId: string) {
  const [row] = await m.query(
    `SELECT id FROM wms.locations WHERE organisation_id = $1 AND kind = 'in_transit' AND status <> 'archived'
      ORDER BY code LIMIT 1`,
    [organisationId],
  );
  if (!row) throw new BadRequestException('No in-transit location is set up for transfers');
  return row.id as string;
}

export async function loadPicks(m: EntityManager, transferId: string): Promise<PickRow[]> {
  return m.query(
    `SELECT id, line_id, sku_id, batch_id, bin_id, reservation_id, qty::float AS qty,
            dispatched_qty::float AS dispatched_qty, received_qty::float AS received_qty,
            resolved_qty::float AS resolved_qty, unit_cost_paise::text AS unit_cost_paise
       FROM wms.transfer_picks WHERE transfer_id = $1 ORDER BY created_at, id FOR UPDATE`,
    [transferId],
  );
}

const open = (p: PickRow): number =>
  Math.max(0, Math.round((p.dispatched_qty - p.received_qty - p.resolved_qty) * 1000) / 1000);

/**
 * Books received units out of IN-TRANSIT (ledger `transfer_in`), optionally into the
 * destination (owned-not-controlled: no bins), and rolls the quantities and status up.
 * Units beyond what is still in transit (excess) are recorded on the line only.
 */
export async function receiveFromTransit(
  m: EntityManager,
  deps: TransitDeps,
  ctx: Ctx,
  input: {
    transfer: TransferRow;
    received: { skuId: string; batchId: string | null; qty: number }[];
    /** Owned-not-controlled destination: book the units there too (no GRN). */
    bookDestination: boolean;
    grnId?: string | null;
    clientEventId?: string | null;
  },
) {
  const t = input.transfer;
  if (!['in_transit', 'received'].includes(t.status))
    throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}, not in transit`);
  const picks = await loadPicks(m, t.id);
  const transit = await inTransitLocation(m, ctx.organisationId);
  const outLines: LedgerLine[] = [];
  const inLines: LedgerLine[] = [];
  const excessBySku = new Map<string, number>();
  for (const r of input.received) {
    if (!(r.qty > 0)) continue;
    const mine = picks.filter((p) => p.sku_id === r.skuId);
    const spread = spreadReceipt(
      mine.map((p) => ({ id: p.id, batchId: p.batch_id, open: open(p) })),
      r.batchId,
      r.qty,
    );
    for (const take of spread.take) {
      const p = mine.find((x) => x.id === take.id)!;
      p.received_qty += take.qty;
      outLines.push({
        skuId: p.sku_id,
        batchId: p.batch_id,
        fromState: 'dispatched',
        qty: take.qty,
        unitCostPaise: p.unit_cost_paise,
        documentLineId: p.id,
      });
      if (input.bookDestination)
        inLines.push({
          skuId: p.sku_id,
          batchId: p.batch_id,
          toState: 'available',
          qty: take.qty,
          unitCostPaise: p.unit_cost_paise,
          documentLineId: p.id,
        });
    }
    if (spread.excess > 0) {
      if (input.bookDestination)
        throw new BadRequestException(`More ${r.skuId} received than is in transit on ${t.stn_no}`);
      excessBySku.set(r.skuId, (excessBySku.get(r.skuId) ?? 0) + spread.excess);
    }
  }
  if (outLines.length)
    await deps.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: transit,
        reasonCode: 'transfer_in',
        documentKind: 'stn',
        documentId: t.stn_no,
        actorUserId: ctx.actor.userId,
        clientEventId: input.clientEventId ? `${input.clientEventId}:transit` : null,
        lines: outLines,
      },
      m,
    );
  if (inLines.length)
    await deps.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: t.to_location_id,
        reasonCode: 'transfer_in',
        documentKind: 'stn',
        documentId: t.stn_no,
        actorUserId: ctx.actor.userId,
        clientEventId: input.clientEventId ? `${input.clientEventId}:destination` : null,
        lines: inLines,
      },
      m,
    );
  for (const p of picks)
    await m.query(
      `UPDATE wms.transfer_picks SET received_qty = $2, updated_at = now() WHERE id = $1`,
      [p.id, p.received_qty],
    );
  await m.query(
    `UPDATE wms.transfer_lines l SET received_qty = coalesce(
        (SELECT sum(p.received_qty) FROM wms.transfer_picks p WHERE p.line_id = l.id), 0), updated_at = now()
      WHERE l.transfer_id = $1`,
    [t.id],
  );
  for (const [skuId, qty] of excessBySku)
    await m.query(
      `UPDATE wms.transfer_lines SET received_qty = received_qty + $3, updated_at = now()
        WHERE id = (SELECT id FROM wms.transfer_lines WHERE transfer_id = $1 AND sku_id = $2 ORDER BY line_no LIMIT 1)`,
      [t.id, skuId, qty],
    );
  const [totals] = await m.query(
    `SELECT coalesce(sum(dispatched_qty), 0)::float AS dispatched, coalesce(sum(received_qty), 0)::float AS received
       FROM wms.transfer_lines WHERE transfer_id = $1`,
    [t.id],
  );
  const status = statusAfterReceipt(totals.dispatched, totals.received);
  await m.query(
    `UPDATE wms.transfers SET status = $2, received_at = coalesce(received_at, now()), received_by = $3,
            grn_id = coalesce($4, grn_id), updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
    [t.id, status, ctx.actor.userId, input.grnId ?? null],
  );
  t.status = status;
  await deps.outbox.enqueue(m, {
    organisationId: ctx.organisationId,
    eventType: 'wms.transfer.received',
    aggregateKind: 'transfer',
    aggregateId: t.id,
    payload: (await transferPayload(m, t.id)) as unknown as Record<string, unknown>,
  });
  await deps.audit.record(m, {
    organisationId: ctx.organisationId,
    locationId: t.to_location_id,
    action: 'transfer.received',
    subjectKind: 'transfer',
    subjectId: t.id,
    actorUserId: ctx.actor.userId,
    after: {
      status,
      dispatched: totals.dispatched,
      received: totals.received,
      grnId: input.grnId ?? null,
    },
  });
  return { status, dispatched: totals.dispatched, received: totals.received };
}

/** Locks the transfer that an expected receipt (GRN of kind transfer) belongs to. */
export async function transferForExpectation(
  m: EntityManager,
  organisationId: string,
  expectationId: string,
): Promise<TransferRow> {
  const [t] = await m.query(
    `SELECT * FROM wms.transfers WHERE organisation_id = $1 AND expectation_id = $2 FOR UPDATE`,
    [organisationId, expectationId],
  );
  if (!t) throw new NotFoundException('No transfer belongs to this expected receipt');
  return t;
}

export async function transferPayload(
  m: EntityManager,
  id: string,
): Promise<WmsTransferEventPayload> {
  const [t] = await m.query(`SELECT * FROM wms.transfers WHERE id = $1`, [id]);
  const lines = await m.query(
    `SELECT id AS "lineId", sku_id AS "skuId", batch_id AS "batchId", qty::float AS qty,
            dispatched_qty::float AS "dispatchedQty", received_qty::float AS "receivedQty",
            unit_cost_paise::text AS "unitCostPaise"
       FROM wms.transfer_lines WHERE transfer_id = $1 ORDER BY line_no`,
    [id],
  );
  return {
    transferId: id,
    stnNo: t.stn_no,
    fromLocationId: t.from_location_id,
    toLocationId: t.to_location_id,
    status: t.status,
    challanNo: t.challan_no,
    ewayBillNo: t.eway_bill_no,
    vehicleNo: t.vehicle_no,
    valuePaise: String(t.value_paise),
    lines,
    resolution: t.resolution ?? null,
  };
}
