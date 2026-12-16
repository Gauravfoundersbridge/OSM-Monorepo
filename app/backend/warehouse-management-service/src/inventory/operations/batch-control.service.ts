import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsBatchAction, WmsBatchStatusPayload, WmsEventType } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { Ctx, systemCtx } from '../../common/request-context';
import { OutboxService } from '../../outbox/outbox.service';
import { AdjustmentsService } from './adjustments.service';
import { MovesService } from './moves.service';
import { BatchActionDto } from './operations.dto';
import { refreshAndAnnounce, requireReason } from './ops-support';

type BatchStatus = 'active' | 'expired' | 'recalled' | 'blocked';

interface BatchRow {
  id: string;
  organisation_id: string;
  sku_id: string;
  batch_no: string;
  expires_on: string | null;
  status: BatchStatus;
  version: number;
}

const NEXT_STATUS: Record<WmsBatchAction, { from: BatchStatus[]; event: WmsEventType }> = {
  block: { from: ['active', 'expired'], event: 'wms.batch.blocked' },
  recall: { from: ['active', 'expired', 'blocked'], event: 'wms.batch.recalled' },
  unblock: { from: ['blocked', 'recalled'], event: 'wms.batch.unblocked' },
};

export interface SweepResult {
  expired: number;
  drafts: number;
  moveTasks: number;
  skipped: string[];
}

/**
 * Batch block / recall / unblock and the expiry + recall sweep (task.md §7.3, P4-BE-05).
 * A blocked or recalled batch leaves sellable stock everywhere at once (the summary only
 * counts active, unexpired batches). The sweep moves expired / recalled stock to quarantine
 * and drafts a write-off adjustment per location, once.
 */
@Injectable()
export class BatchControlService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BatchControlService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly adjustments: AdjustmentsService,
    private readonly moves: MovesService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    // Nightly-style sweep, in-process until cron-scheduler wiring lands (like invariants).
    this.timer = setInterval(
      () => void this.sweepAll().catch((e) => this.logger.error(e)),
      86_400_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async act(ctx: Ctx, batchId: string, dto: BatchActionDto) {
    const outcome = await this.dataSource.transaction(async (m) => {
      const [batch]: BatchRow[] = await m.query(
        `SELECT id, organisation_id, sku_id, batch_no, expires_on::text, status, version
           FROM wms.batches WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [batchId, ctx.organisationId],
      );
      if (!batch) throw new NotFoundException(`Batch ${batchId} not found`);
      const rule = NEXT_STATUS[dto.action];
      if (!rule.from.includes(batch.status))
        throw new WmsError('INVALID_STATUS', `Cannot ${dto.action} a ${batch.status} batch`);
      await requireReason(m, ctx.organisationId, ['block', 'hold', 'damage'], dto.reasonCode);
      const expired = batch.expires_on !== null && batch.expires_on < today();
      const status: BatchStatus =
        dto.action === 'block'
          ? 'blocked'
          : dto.action === 'recall'
            ? 'recalled'
            : expired
              ? 'expired'
              : 'active';
      await m.query(
        `UPDATE wms.batches SET status = $2, status_reason = $3, status_note = $4, status_changed_at = now(),
                status_changed_by = $5, updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
        [batchId, status, dto.reasonCode, dto.note ?? null, ctx.actor.userId],
      );
      const locationIds = await this.announce(m, ctx.organisationId, batch, {
        status,
        event: rule.event,
        reasonCode: dto.reasonCode,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: `batch.${dto.action}`,
        subjectKind: 'batch',
        subjectId: batchId,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        before: { status: batch.status },
        after: { status, note: dto.note ?? null, locations: locationIds.length },
      });
      return { id: batchId, batchNo: batch.batch_no, status, locations: locationIds.length };
    });
    // A recall immediately quarantines and drafts the write-off (scenario 11).
    const sweep =
      outcome.status === 'recalled' ? await this.sweep(ctx.organisationId, [batchId], ctx) : null;
    return { ...outcome, sweep };
  }

  /** Runs the sweep for every tenant (scheduled). */
  async sweepAll(): Promise<void> {
    const tenants: { id: string }[] = await this.dataSource.query(`SELECT id FROM wms.tenants`);
    for (const t of tenants) {
      const r = await this.sweep(t.id);
      if (r.expired || r.drafts || r.moveTasks)
        this.logger.log(`batch sweep ${t.id}: ${JSON.stringify(r)}`);
    }
  }

  /**
   * 1. Active batches past expiry become `expired` (event `wms.batch.expired`).
   * 2. For each expired / recalled batch with stock at a warehouse, once per location:
   *    move tasks into quarantine for stock outside quarantine / damaged zones, and a
   *    draft scrap adjustment for the stock (lines at the quarantine bin when moved).
   */
  async sweep(organisationId: string, batchIds?: string[], actor?: Ctx): Promise<SweepResult> {
    const ctx = actor ?? systemCtx(organisationId);
    const result: SweepResult = { expired: 0, drafts: 0, moveTasks: 0, skipped: [] };
    const filter = batchIds?.length ? batchIds : null;

    const expiredRows: BatchRow[] = await this.dataSource.transaction(async (m) => {
      // UPDATE … RETURNING comes back from the pg driver as [rows, rowCount].
      const [rows]: [BatchRow[], number] = await m.query(
        `UPDATE wms.batches SET status = 'expired', status_reason = 'expired', status_changed_at = now(),
                updated_at = now(), version = version + 1
          WHERE organisation_id = $1 AND status = 'active' AND expires_on < current_date
            AND ($2::uuid[] IS NULL OR id = ANY($2))
          RETURNING id, organisation_id, sku_id, batch_no, expires_on::text, status, version`,
        [organisationId, filter],
      );
      for (const b of rows)
        await this.announce(m, organisationId, b, {
          status: 'expired',
          event: 'wms.batch.expired',
          reasonCode: 'expired',
        });
      return rows;
    });
    result.expired = expiredRows.length;

    const targets: {
      batch_id: string;
      batch_no: string;
      status: BatchStatus;
      location_id: string;
      location_code: string;
    }[] = await this.dataSource.query(
      `SELECT DISTINCT bt.id AS batch_id, bt.batch_no, bt.status, l.id AS location_id, l.code AS location_code
           FROM wms.batches bt JOIN wms.inventory_items i ON i.batch_id = bt.id AND i.qty > 0
           JOIN wms.locations l ON l.id = i.location_id AND l.kind = 'warehouse'
          WHERE bt.organisation_id = $1 AND bt.status IN ('expired', 'recalled')
            AND i.state IN ('available', 'received', 'qc_hold', 'returned', 'damaged')
            AND ($2::uuid[] IS NULL OR bt.id = ANY($2))
            AND NOT EXISTS (SELECT 1 FROM wms.adjustments a WHERE a.organisation_id = bt.organisation_id
                  AND a.location_id = l.id AND a.source_kind = 'batch_sweep' AND a.source_id = bt.id::text
                  AND a.status NOT IN ('rejected', 'cancelled'))
          ORDER BY l.code, bt.batch_no`,
      [organisationId, filter],
    );
    for (const t of targets) {
      try {
        const made = await this.dataSource.transaction((m) => this.quarantine(m, ctx, t));
        result.drafts += 1;
        result.moveTasks += made;
      } catch (error) {
        const message = `${t.batch_no} @ ${t.location_code}: ${(error as Error).message}`;
        result.skipped.push(message);
        this.logger.warn(`sweep skipped ${message}`);
      }
    }
    return result;
  }

  private async quarantine(
    m: EntityManager,
    ctx: Ctx,
    t: { batch_id: string; batch_no: string; status: BatchStatus; location_id: string },
  ): Promise<number> {
    const [qBin] = await m.query(
      `SELECT b.id FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
        WHERE b.location_id = $1 AND z.kind = 'quarantine' AND z.status = 'active' AND b.status <> 'blocked'
        ORDER BY b.pick_sequence, b.code LIMIT 1`,
      [t.location_id],
    );
    const positions: {
      bin_id: string;
      sku_id: string;
      state: string;
      qty: number;
      zone_kind: string;
    }[] = await m.query(
      `SELECT i.bin_id, i.sku_id, i.state, i.qty::float AS qty, z.kind AS zone_kind
           FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id JOIN wms.zones z ON z.id = b.zone_id
          WHERE i.location_id = $1 AND i.batch_id = $2 AND i.qty > 0
            AND i.state IN ('available', 'received', 'qc_hold', 'returned', 'damaged')
          ORDER BY b.pick_sequence, i.state`,
      [t.location_id, t.batch_id],
    );
    let moveTasks = 0;
    const lines: {
      skuId: string;
      binId: string;
      batchId: string;
      state: 'available';
      qtyDelta: number;
      note: string;
    }[] = [];
    const byBin = new Map<string, number>();
    for (const p of positions) {
      const movable =
        qBin && p.state === 'available' && !['quarantine', 'damaged'].includes(p.zone_kind);
      if (movable) {
        await this.moves.insert(m, ctx, {
          locationId: t.location_id,
          skuId: p.sku_id,
          batchId: t.batch_id,
          fromBinId: p.bin_id,
          toBinId: qBin.id,
          qty: p.qty,
          state: 'available',
          kind: 'move',
          source: 'quarantine',
          note: `${t.status} batch ${t.batch_no}: move to quarantine`,
        });
        moveTasks += 1;
        byBin.set(qBin.id, (byBin.get(qBin.id) ?? 0) + p.qty);
      } else {
        lines.push({
          skuId: p.sku_id,
          binId: p.bin_id,
          batchId: t.batch_id,
          state: p.state as 'available',
          qtyDelta: -p.qty,
          note: `${t.status} batch ${t.batch_no}`,
        });
      }
    }
    const skuId = positions[0]?.sku_id;
    for (const [binId, qty] of byBin)
      lines.push({
        skuId,
        binId,
        batchId: t.batch_id,
        state: 'available',
        qtyDelta: -qty,
        note: `${t.status} batch ${t.batch_no} (after quarantine move)`,
      });
    await this.adjustments.createDraftForSweep(m, ctx, {
      locationId: t.location_id,
      kind: 'scrap',
      reasonCode: t.status === 'expired' ? 'expired' : 'recall',
      note: `Auto-drafted: ${t.status} batch ${t.batch_no}. Review, then submit for approval.`,
      lines,
      batchId: t.batch_id,
    });
    return moveTasks;
  }

  /** Refreshes summaries wherever the batch has stock and emits the batch event. */
  private async announce(
    m: EntityManager,
    organisationId: string,
    batch: BatchRow,
    change: { status: BatchStatus; event: WmsEventType; reasonCode: string | null },
  ): Promise<string[]> {
    const locations: { location_id: string }[] = await m.query(
      `SELECT DISTINCT location_id FROM wms.inventory_items WHERE batch_id = $1 AND qty > 0`,
      [batch.id],
    );
    const locationIds = locations.map((l) => l.location_id);
    for (const locationId of locationIds)
      await refreshAndAnnounce(m, this.outbox, organisationId, locationId, [batch.sku_id], {
        reasonCode: `batch_${change.status}`,
        documentKind: 'batch',
        documentId: batch.id,
      });
    const payload: WmsBatchStatusPayload = {
      batchId: batch.id,
      batchNo: batch.batch_no,
      skuId: batch.sku_id,
      status: change.status,
      previousStatus: batch.status,
      reasonCode: change.reasonCode,
      locationIds,
    };
    await this.outbox.enqueue(m, {
      organisationId,
      eventType: change.event,
      aggregateKind: 'batch',
      aggregateId: batch.id,
      payload: payload as unknown as Record<string, unknown>,
    });
    return locationIds;
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
