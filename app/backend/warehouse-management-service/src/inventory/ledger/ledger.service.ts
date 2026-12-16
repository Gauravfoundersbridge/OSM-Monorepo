import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { WmsLedgerReason, WmsStockState } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { OutboxService } from '../../outbox/outbox.service';

/** States that occupy bin capacity (task.md §7.1); mirrors the SQL in migration 0003. */
const CAPACITY_STATES: WmsStockState[] = [
  'received',
  'qc_hold',
  'available',
  'reserved',
  'returned',
  'damaged',
];

/**
 * Postings that receive goods into the warehouse; only these honour `bins.is_receivable`
 * (task.md §7.2). Stock found by an adjustment can be booked where it was found.
 */
const RECEIPT_REASONS: WmsLedgerReason[] = [
  'receipt',
  'opening_balance',
  'return_receipt',
  'transfer_in',
];

export interface LedgerLine {
  skuId: string;
  batchId?: string | null;
  fromBinId?: string | null;
  toBinId?: string | null;
  fromState?: WmsStockState | null;
  toState?: WmsStockState | null;
  qty: number;
  /** Required for stock entering the location (no fromState): becomes a FIFO cost layer. */
  unitCostPaise?: string | null;
  documentLineId?: string | null;
  note?: string | null;
}

export interface Posting {
  organisationId: string;
  locationId: string;
  reasonCode: WmsLedgerReason;
  documentKind: string;
  documentId: string;
  actorUserId: string | null;
  lines: LedgerLine[];
  occurredAt?: Date;
  /** Idempotency: a replay with the same id returns the first result and writes nothing. */
  clientEventId?: string | null;
  /** Lets a supervisor knowingly overfill a bin (CAPACITY_EXCEEDED otherwise). */
  forceCapacity?: { reason: string } | null;
}

export interface PostingResult {
  postingId: string;
  replayed: boolean;
  lines: number;
}

interface BinRow {
  id: string;
  location_id: string;
  code: string;
  status: string;
  is_receivable: boolean;
  mixed_sku_allowed: boolean;
  mixed_batch_allowed: boolean;
  fixed_sku_id: string | null;
  capacity_measure: 'units' | 'volume' | 'weight';
  capacity_units: number;
  capacity_volume_cm3: string | null;
  capacity_weight_g: string | null;
  used_units: number;
  used_volume_cm3: number;
  used_weight_g: number;
}

/**
 * The single door to stock (task.md §5, P3-BE-01). Every quantity change in the WMS is a
 * posting here: validated, locked in a deterministic order, written to the append-only ledger,
 * applied to positions, summaries, bin usage and FIFO cost layers, audited and announced via
 * the outbox, all in one transaction.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async post(posting: Posting, manager?: EntityManager): Promise<PostingResult> {
    if (manager) return this.postIn(manager, posting);
    return this.dataSource.transaction((m) => this.postIn(m, posting));
  }

  private async postIn(m: EntityManager, p: Posting): Promise<PostingResult> {
    if (p.lines.length === 0) throw new BadRequestException('A posting needs at least one line');
    if (p.clientEventId) {
      // Insert-or-read under the primary key: concurrent replays serialise on this row.
      const inserted = await m.query(
        `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'ledger')
         ON CONFLICT (client_event_id) DO NOTHING RETURNING client_event_id`,
        [p.clientEventId, p.organisationId],
      );
      if (inserted.length === 0) {
        const [prior] = await m.query(
          `SELECT result FROM wms.idempotency_keys WHERE client_event_id = $1`,
          [p.clientEventId],
        );
        return { ...(prior?.result as PostingResult), replayed: true };
      }
    }

    const location = await this.validateLocation(m, p);
    const skus = await this.loadSkus(m, p);
    const bins = await this.loadBins(m, p);
    const batches = await this.loadBatches(m, p);

    for (const [i, line] of p.lines.entries()) {
      const where = `line ${i + 1}`;
      if (!(line.qty > 0)) throw new BadRequestException(`${where}: qty must be > 0`);
      if (!line.fromState && !line.toState)
        throw new BadRequestException(`${where}: needs fromState or toState`);
      const sku = skus.get(line.skuId);
      if (!sku) throw new NotFoundException(`${where}: SKU ${line.skuId} not found`);
      if (sku.is_batch_tracked && !line.batchId)
        throw new WmsError('BATCH_REQUIRED', `${where}: SKU ${sku.code} is batch-tracked`);
      if (line.batchId) {
        const batch = batches.get(line.batchId);
        if (!batch || batch.sku_id !== line.skuId)
          throw new BadRequestException(`${where}: batch does not belong to SKU ${sku.code}`);
        if (sku.is_expiry_tracked && !batch.expires_on)
          throw new WmsError('EXPIRY_REQUIRED', `${where}: batch ${batch.batch_no} has no expiry`);
      }
      if (location.kind === 'warehouse') {
        // Warehouses track bins for every on-hand state except dispatched / scrapped.
        const binned = (s?: WmsStockState | null): boolean =>
          !!s && s !== 'dispatched' && s !== 'scrapped';
        if (binned(line.toState) && !line.toBinId)
          throw new BadRequestException(`${where}: toBinId is required at a warehouse`);
        if (binned(line.fromState) && !line.fromBinId)
          throw new BadRequestException(`${where}: fromBinId is required at a warehouse`);
      }
      for (const binId of [line.fromBinId, line.toBinId]) {
        if (binId && !bins.has(binId))
          throw new NotFoundException(`${where}: bin ${binId} not found at this location`);
      }
      if (
        line.toBinId &&
        line.toState &&
        CAPACITY_STATES.includes(line.toState) &&
        line.toBinId !== line.fromBinId
      ) {
        const bin = bins.get(line.toBinId)!;
        if (bin.status === 'blocked')
          throw new WmsError('BIN_BLOCKED', `${where}: bin ${bin.code} is blocked`);
        if (!line.fromState && RECEIPT_REASONS.includes(p.reasonCode) && !bin.is_receivable)
          throw new WmsError('BIN_BLOCKED', `${where}: bin ${bin.code} does not accept receipts`);
        if (bin.fixed_sku_id && bin.fixed_sku_id !== line.skuId)
          throw new WmsError(
            'MIXED_SKU_NOT_ALLOWED',
            `${where}: bin ${bin.code} is fixed to another SKU`,
          );
      }
      if (
        !line.fromState &&
        line.toState !== 'dispatched' &&
        line.unitCostPaise == null &&
        !batches.get(line.batchId ?? '')?.unit_cost_paise &&
        !sku.standard_cost_paise
      )
        throw new BadRequestException(
          `${where}: unitCostPaise is required for stock entering the location`,
        );
    }

    // Deterministic lock order: summaries by sku, then positions by key (avoids deadlocks).
    const skuIds = [...new Set(p.lines.map((l) => l.skuId))].sort();
    for (const skuId of skuIds)
      await m.query(
        `INSERT INTO wms.stock_summary (organisation_id, location_id, sku_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [p.organisationId, p.locationId, skuId],
      );
    await m.query(
      `SELECT 1 FROM wms.stock_summary WHERE location_id = $1 AND sku_id = ANY($2) ORDER BY sku_id FOR UPDATE`,
      [p.locationId, skuIds],
    );

    const postingId = randomUUID();
    const occurredAt = p.occurredAt ?? new Date();
    const touchedBins = new Set<string>();

    for (const line of p.lines) {
      const batchId = line.batchId ?? null;
      let costLayerId: string | null = null;
      let unitCost: string | null = line.unitCostPaise ?? null;

      if (line.fromState) {
        const [row] = await m.query(
          `SELECT id, qty::float AS qty FROM wms.inventory_items
            WHERE location_id = $1 AND bin_id IS NOT DISTINCT FROM $2 AND sku_id = $3
              AND batch_id IS NOT DISTINCT FROM $4 AND state = $5 FOR UPDATE`,
          [p.locationId, line.fromBinId ?? null, line.skuId, batchId, line.fromState],
        );
        if (!row || row.qty + 1e-9 < line.qty) {
          const sku = skus.get(line.skuId)!;
          const bin = line.fromBinId ? bins.get(line.fromBinId)?.code : 'no bin';
          throw new WmsError(
            'INSUFFICIENT_AVAILABLE',
            `${sku.code} in ${bin} (${line.fromState}): have ${row?.qty ?? 0}, need ${line.qty}`,
          );
        }
        await m.query(
          `UPDATE wms.inventory_items SET qty = qty - $2, last_movement_at = $3 WHERE id = $1`,
          [row.id, line.qty, occurredAt],
        );
        if (line.fromBinId) touchedBins.add(line.fromBinId);
      }

      if (line.toState) {
        await m.query(
          `INSERT INTO wms.inventory_items (organisation_id, location_id, bin_id, sku_id, batch_id, state, qty, last_movement_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT ON CONSTRAINT uq_wms_inventory_items
           DO UPDATE SET qty = wms.inventory_items.qty + EXCLUDED.qty, last_movement_at = EXCLUDED.last_movement_at`,
          [
            p.organisationId,
            p.locationId,
            line.toBinId ?? null,
            line.skuId,
            batchId,
            line.toState,
            line.qty,
            occurredAt,
          ],
        );
        if (line.toBinId) touchedBins.add(line.toBinId);
      }

      // FIFO cost layers: created when stock enters the location, consumed when it leaves
      // (or is scrapped / dispatched). In-location state or bin moves keep their layer.
      const leaves =
        (!line.toState || line.toState === 'scrapped' || line.toState === 'dispatched') &&
        line.fromState &&
        line.fromState !== 'dispatched';
      const enters =
        !line.fromState &&
        line.toState &&
        line.toState !== 'dispatched' &&
        line.toState !== 'scrapped';
      if (enters) {
        unitCost =
          unitCost ??
          batches.get(batchId ?? '')?.unit_cost_paise ??
          skus.get(line.skuId)!.standard_cost_paise ??
          '0';
        const [layer] = await m.query(
          `INSERT INTO wms.cost_layers (organisation_id, location_id, sku_id, batch_id, source_kind, source_id, received_at, qty_in, qty_remaining, unit_cost_paise)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9) RETURNING id`,
          [
            p.organisationId,
            p.locationId,
            line.skuId,
            batchId,
            p.documentKind,
            p.documentId,
            occurredAt,
            line.qty,
            unitCost,
          ],
        );
        costLayerId = layer.id;
      } else if (leaves) {
        const consumed = await this.consumeLayers(m, p.locationId, line.skuId, line.qty);
        unitCost = consumed.avgUnitCostPaise;
      }

      await m.query(
        `INSERT INTO wms.stock_ledger (organisation_id, posting_id, location_id, sku_id, batch_id, from_bin_id, to_bin_id,
           from_state, to_state, qty, reason_code, document_kind, document_id, document_line_id, unit_cost_paise,
           cost_layer_id, actor_user_id, occurred_at, client_event_id, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
        [
          p.organisationId,
          postingId,
          p.locationId,
          line.skuId,
          batchId,
          line.fromBinId ?? null,
          line.toBinId ?? null,
          line.fromState ?? null,
          line.toState ?? null,
          line.qty,
          p.reasonCode,
          p.documentKind,
          p.documentId,
          line.documentLineId ?? null,
          unitCost,
          costLayerId,
          p.actorUserId,
          occurredAt,
          p.clientEventId ?? null,
          line.note ?? null,
        ],
      );
    }

    await m.query(
      `DELETE FROM wms.inventory_items WHERE location_id = $1 AND sku_id = ANY($2) AND qty = 0`,
      [p.locationId, skuIds],
    );

    // Bin rules after the move: mixing and capacity (CAPACITY_EXCEEDED unless forced).
    for (const binId of [...touchedBins].sort()) {
      await this.checkMixing(m, bins.get(binId)!);
      await m.query(`SELECT wms.refresh_bin_usage($1)`, [binId]);
      const [usage] = await m.query(
        `SELECT b.code, b.status, CASE bt.capacity_measure
            WHEN 'units' THEN b.used_units / nullif(b.capacity_units, 0)
            WHEN 'volume' THEN b.used_volume_cm3 / nullif(b.capacity_volume_cm3, 0)
            ELSE b.used_weight_g / nullif(b.capacity_weight_g, 0) END::float AS ratio,
            (SELECT bool_or(l.to_bin_id = b.id) FROM unnest($2::uuid[]) AS l(to_bin_id)) AS received
           FROM wms.bins b JOIN wms.bin_types bt ON bt.id = b.bin_type_id WHERE b.id = $1`,
        [
          binId,
          p.lines.filter((l) => l.toBinId && l.toBinId !== l.fromBinId).map((l) => l.toBinId),
        ],
      );
      if (usage.received && usage.ratio > 1) {
        if (!p.forceCapacity)
          throw new WmsError(
            'CAPACITY_EXCEEDED',
            `Bin ${usage.code} would be at ${Math.round(usage.ratio * 100)}% of capacity`,
          );
        await m.query(`UPDATE wms.bins SET over_capacity = true WHERE id = $1`, [binId]);
      }
    }

    for (const skuId of skuIds)
      await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
        p.organisationId,
        p.locationId,
        skuId,
      ]);

    const totalQty = p.lines.reduce((s, l) => s + l.qty, 0);
    await this.audit.record(m, {
      organisationId: p.organisationId,
      locationId: p.locationId,
      action: `stock.${p.reasonCode}`,
      subjectKind: p.documentKind,
      subjectId: postingId,
      actorUserId: p.actorUserId,
      after: {
        documentId: p.documentId,
        lines: p.lines.length,
        qty: totalQty,
        forced: p.forceCapacity ?? undefined,
      },
      reason: p.forceCapacity?.reason ?? null,
    });
    await this.outbox.enqueue(m, {
      organisationId: p.organisationId,
      eventType: 'wms.stock.changed',
      aggregateKind: 'location',
      aggregateId: p.locationId,
      payload: {
        postingId,
        reasonCode: p.reasonCode,
        documentKind: p.documentKind,
        documentId: p.documentId,
        skuIds,
      },
      occurredAt,
    });

    const result: PostingResult = { postingId, replayed: false, lines: p.lines.length };
    if (p.clientEventId)
      await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
        p.clientEventId,
        JSON.stringify(result),
      ]);
    return result;
  }

  private async consumeLayers(m: EntityManager, locationId: string, skuId: string, qty: number) {
    const layers: { id: string; qty: number; cost: string }[] = await m.query(
      `SELECT id, qty_remaining::float AS qty, unit_cost_paise AS cost FROM wms.cost_layers
        WHERE location_id = $1 AND sku_id = $2 AND qty_remaining > 0 ORDER BY received_at, created_at FOR UPDATE`,
      [locationId, skuId],
    );
    let remaining = qty;
    let value = 0;
    for (const layer of layers) {
      if (remaining <= 0) break;
      const take = Math.min(layer.qty, remaining);
      await m.query(`UPDATE wms.cost_layers SET qty_remaining = qty_remaining - $2 WHERE id = $1`, [
        layer.id,
        take,
      ]);
      value += take * Number(layer.cost);
      remaining -= take;
    }
    if (remaining > 1e-9)
      throw new WmsError(
        'INSUFFICIENT_AVAILABLE',
        `cost layers short by ${remaining} for SKU ${skuId}`,
      );
    return { avgUnitCostPaise: String(Math.round(value / qty)) };
  }

  private async checkMixing(m: EntityManager, bin: BinRow): Promise<void> {
    if (bin.mixed_sku_allowed && bin.mixed_batch_allowed) return;
    const [mix] = await m.query(
      `SELECT count(*)::int AS skus, coalesce(max(n), 0)::int AS batches FROM (
         SELECT sku_id, count(DISTINCT batch_id) AS n
           FROM wms.inventory_items WHERE bin_id = $1 AND qty > 0 AND state <> 'scrapped' GROUP BY sku_id) x`,
      [bin.id],
    );
    if (!bin.mixed_sku_allowed && mix.skus > 1)
      throw new WmsError('MIXED_SKU_NOT_ALLOWED', `Bin ${bin.code} holds one SKU only`);
    if (!bin.mixed_batch_allowed && (mix.batches ?? 0) > 1)
      throw new WmsError('MIXED_SKU_NOT_ALLOWED', `Bin ${bin.code} holds one batch per SKU only`);
  }

  private async validateLocation(m: EntityManager, p: Posting) {
    const [location] = await m.query(
      `SELECT id, code, kind, status FROM wms.locations WHERE id = $1 AND organisation_id = $2`,
      [p.locationId, p.organisationId],
    );
    if (!location) throw new NotFoundException(`Location ${p.locationId} not found`);
    if (location.status === 'archived')
      throw new WmsError('BIN_BLOCKED', `Location ${location.code} is archived`);
    return location as { id: string; code: string; kind: string; status: string };
  }

  private async loadSkus(m: EntityManager, p: Posting) {
    const rows = await m.query(
      `SELECT id, code, is_batch_tracked, is_expiry_tracked, standard_cost_paise FROM wms.skus WHERE organisation_id = $1 AND id = ANY($2)`,
      [p.organisationId, [...new Set(p.lines.map((l) => l.skuId))]],
    );
    return new Map<
      string,
      {
        id: string;
        code: string;
        is_batch_tracked: boolean;
        is_expiry_tracked: boolean;
        standard_cost_paise: string | null;
      }
    >(rows.map((r: { id: string }) => [r.id, r]));
  }

  private async loadBins(m: EntityManager, p: Posting) {
    const ids = [
      ...new Set(p.lines.flatMap((l) => [l.fromBinId, l.toBinId]).filter((x): x is string => !!x)),
    ].sort();
    if (ids.length === 0) return new Map<string, BinRow>();
    const rows: BinRow[] = await m.query(
      `SELECT b.id, b.location_id, b.code, b.status, b.is_receivable, b.mixed_sku_allowed, b.mixed_batch_allowed, b.fixed_sku_id,
              bt.capacity_measure, b.capacity_units, b.capacity_volume_cm3, b.capacity_weight_g,
              b.used_units::float AS used_units, b.used_volume_cm3::float AS used_volume_cm3, b.used_weight_g::float AS used_weight_g
         FROM wms.bins b JOIN wms.bin_types bt ON bt.id = b.bin_type_id
        WHERE b.id = ANY($1) AND b.location_id = $2 ORDER BY b.id FOR UPDATE OF b`,
      [ids, p.locationId],
    );
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async loadBatches(m: EntityManager, p: Posting) {
    const ids = [...new Set(p.lines.map((l) => l.batchId).filter((x): x is string => !!x))];
    if (ids.length === 0)
      return new Map<
        string,
        {
          sku_id: string;
          batch_no: string;
          expires_on: string | null;
          unit_cost_paise: string | null;
        }
      >();
    const rows = await m.query(
      `SELECT id, sku_id, batch_no, expires_on, unit_cost_paise FROM wms.batches WHERE id = ANY($1)`,
      [ids],
    );
    return new Map<
      string,
      {
        sku_id: string;
        batch_no: string;
        expires_on: string | null;
        unit_cost_paise: string | null;
      }
    >(rows.map((r: { id: string }) => [r.id, r]));
  }
}
