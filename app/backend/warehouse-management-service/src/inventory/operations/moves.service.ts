import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WmsMoveTaskKind,
  WmsMoveTaskSource,
  WmsStockMovedPayload,
  WmsStockState,
} from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../../common/request-context';
import { OutboxService } from '../../outbox/outbox.service';
import { LedgerService } from '../ledger/ledger.service';
import { CreateMoveDto, ExecuteMoveDto, ListMovesQuery } from './operations.dto';
import { loadLocation, nextDocumentNo, userName } from './ops-support';

export interface NewMoveTask {
  locationId: string;
  skuId: string;
  batchId: string | null;
  fromBinId: string;
  toBinId: string;
  qty: number;
  state?: WmsStockState;
  note?: string | null;
  kind?: WmsMoveTaskKind;
  source?: WmsMoveTaskSource;
  ruleId?: string | null;
  assignedTo?: string | null;
}

interface MoveTaskRow {
  id: string;
  task_no: string;
  location_id: string;
  kind: WmsMoveTaskKind;
  sku_id: string;
  batch_id: string | null;
  from_bin_id: string;
  to_bin_id: string;
  state: WmsStockState;
  qty: string;
  status: string;
}

/**
 * Bin moves and replenishment tasks (task.md §7.5, P4-BE-03). A task is planned (web or
 * replenishment generator), then executed through the ledger as one `move` / `replenish`
 * posting. Supervisors may move directly (create + execute). Events: `wms.stock.moved`.
 */
@Injectable()
export class MovesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: Ctx, query: ListMovesQuery) {
    const parsed = parseListQuery(
      query,
      ['created_at', 'task_no', 'status', 'executed_at'] as const,
      'DESC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['t.organisation_id = $1', '($2::uuid[] IS NULL OR t.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.kind) add('t.kind = ?', query.kind);
    if (query.status) add('t.status = ?', query.status);
    if (query.state_group === 'open') where.push(`t.status IN ('open', 'in_progress')`);
    if (query.state_group === 'closed') where.push(`t.status IN ('done', 'cancelled')`);
    if (query.sku_id) add('t.sku_id = ?', query.sku_id);
    if (parsed.q)
      add(
        '(t.task_no ILIKE ? OR s.code ILIKE ? OR fb.code ILIKE ? OR tb.code ILIKE ?)',
        `%${parsed.q}%`,
      );
    const order = {
      created_at: 't.created_at',
      task_no: 't.task_no',
      status: 't.status',
      executed_at: 't.executed_at',
    }[parsed.sort.field];
    const from = `FROM wms.move_tasks t JOIN wms.skus s ON s.id = t.sku_id JOIN wms.locations l ON l.id = t.location_id
      JOIN wms.bins fb ON fb.id = t.from_bin_id JOIN wms.bins tb ON tb.id = t.to_bin_id
      LEFT JOIN wms.batches bt ON bt.id = t.batch_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT t.id, t.task_no AS "taskNo", t.kind, t.source, t.status, t.location_id AS "locationId", l.code AS "locationCode",
              t.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", t.batch_id AS "batchId", bt.batch_no AS "batchNo",
              bt.expires_on AS "expiresOn", t.from_bin_id AS "fromBinId", fb.code AS "fromBinCode",
              t.to_bin_id AS "toBinId", tb.code AS "toBinCode", tb.status AS "toBinStatus", t.state, t.qty::float AS qty,
              t.moved_qty::float AS "movedQty", t.rule_id AS "ruleId", t.note, t.cancelled_reason AS "cancelledReason",
              t.created_at AS "createdAt", ${userName('t.created_by')} AS "createdByName",
              t.executed_at AS "executedAt", ${userName('t.executed_by')} AS "executedByName", t.posting_id AS "postingId",
              (SELECT coalesce(sum(i.qty), 0)::float FROM wms.inventory_items i WHERE i.bin_id = t.from_bin_id
                 AND i.sku_id = t.sku_id AND i.batch_id IS NOT DISTINCT FROM t.batch_id AND i.state = t.state) AS "fromBinQty",
              t.version
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, t.task_no DESC LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async create(ctx: Ctx, dto: CreateMoveDto) {
    assertLocationInScope(ctx, dto.locationId);
    if (dto.executeNow && !ctx.actor.permissions.includes('wms.stock.adjust'))
      throw new ForbiddenException('Direct moves need supervisor rights (wms.stock.adjust)');
    const task = await this.dataSource.transaction((m) =>
      this.insert(m, ctx, { ...dto, batchId: dto.batchId ?? null }),
    );
    if (!dto.executeNow) return task;
    return this.execute(ctx, task.id, {});
  }

  /** Validates and stores a planned move (shared with replenishment and the batch sweep). */
  async insert(
    m: EntityManager,
    ctx: Ctx,
    t: NewMoveTask,
  ): Promise<{ id: string; taskNo: string; status: string }> {
    const location = await loadLocation(m, ctx.organisationId, t.locationId);
    if (location.kind !== 'warehouse')
      throw new BadRequestException('Bin moves happen inside a warehouse');
    if (t.fromBinId === t.toBinId) throw new BadRequestException('From and to bin are the same');
    const state = t.state ?? 'available';
    await this.checkTarget(m, ctx, t.locationId, t.toBinId, t.skuId);
    const [from] = await m.query(
      `SELECT b.code, (SELECT coalesce(sum(i.qty), 0)::float FROM wms.inventory_items i WHERE i.bin_id = b.id
                 AND i.sku_id = $3 AND i.batch_id IS NOT DISTINCT FROM $4 AND i.state = $5) AS qty
         FROM wms.bins b WHERE b.id = $1 AND b.location_id = $2`,
      [t.fromBinId, t.locationId, t.skuId, t.batchId, state],
    );
    if (!from) throw new NotFoundException(`Bin ${t.fromBinId} is not at this location`);
    if (from.qty + 1e-9 < t.qty)
      throw new WmsError(
        'INSUFFICIENT_AVAILABLE',
        `Bin ${from.code} has ${from.qty} ${state} of this SKU/batch, cannot move ${t.qty}`,
      );
    const taskNo = await nextDocumentNo(
      m,
      'move_task_no_seq',
      t.kind === 'replenishment' ? 'RPL' : 'MV',
      location.code,
    );
    const [row] = await m.query(
      `INSERT INTO wms.move_tasks (organisation_id, task_no, location_id, kind, source, sku_id, batch_id, from_bin_id,
          to_bin_id, state, qty, rule_id, assigned_to, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15) RETURNING id, status`,
      [
        ctx.organisationId,
        taskNo,
        t.locationId,
        t.kind ?? 'move',
        t.source ?? 'manual',
        t.skuId,
        t.batchId,
        t.fromBinId,
        t.toBinId,
        state,
        t.qty,
        t.ruleId ?? null,
        t.assignedTo ?? null,
        t.note ?? null,
        ctx.actor.userId,
      ],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: t.locationId,
      action: `${t.kind ?? 'move'}.task_created`,
      subjectKind: 'move_task',
      subjectId: row.id,
      actorUserId: ctx.actor.userId,
      after: { taskNo, qty: t.qty, source: t.source ?? 'manual' },
    });
    return { id: row.id, taskNo, status: row.status };
  }

  async execute(ctx: Ctx, id: string, dto: ExecuteMoveDto) {
    if (dto.forceCapacity && !ctx.actor.permissions.includes('wms.stock.adjust'))
      throw new ForbiddenException('Only a supervisor can overfill a bin');
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (!['open', 'in_progress'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `Task ${t.task_no} is ${t.status}`);
      const planned = Number(t.qty);
      const qty = dto.qty ?? planned;
      if (qty > planned + 1e-9)
        throw new BadRequestException(`Cannot move more than planned (${planned})`);
      const toBinId = dto.toBinId ?? t.to_bin_id;
      if (toBinId === t.from_bin_id) throw new BadRequestException('From and to bin are the same');
      if (dto.toBinId) await this.checkTarget(m, ctx, t.location_id, toBinId, t.sku_id);
      const replenish = t.kind === 'replenishment';
      const result = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: t.location_id,
          reasonCode: replenish ? 'replenish' : 'move',
          documentKind: replenish ? 'replenishment_task' : 'move_task',
          documentId: t.task_no,
          actorUserId: ctx.actor.userId,
          clientEventId: `move:${id}`,
          forceCapacity: dto.forceCapacity ? { reason: dto.note ?? 'supervisor override' } : null,
          lines: [
            {
              skuId: t.sku_id,
              batchId: t.batch_id,
              fromBinId: t.from_bin_id,
              toBinId,
              fromState: t.state,
              toState: t.state,
              qty,
              documentLineId: id,
              note: dto.note ?? null,
            },
          ],
        },
        m,
      );
      await m.query(
        `UPDATE wms.move_tasks SET status = 'done', moved_qty = $2, to_bin_id = $3, executed_by = $4, executed_at = now(),
                posting_id = $5, note = coalesce($6, note), updated_by = $4, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [id, qty, toBinId, ctx.actor.userId, result.postingId, dto.note ?? null],
      );
      const payload: WmsStockMovedPayload = {
        taskId: id,
        taskNo: t.task_no,
        kind: t.kind,
        locationId: t.location_id,
        skuId: t.sku_id,
        batchId: t.batch_id,
        fromBinId: t.from_bin_id,
        toBinId,
        qty,
        postingId: result.postingId,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.stock.moved',
        aggregateKind: 'move_task',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: `${t.kind}.executed`,
        subjectKind: 'move_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.forceCapacity ? (dto.note ?? 'supervisor override') : null,
        after: {
          qty,
          planned,
          toBinOverridden: Boolean(dto.toBinId && dto.toBinId !== t.to_bin_id),
          postingId: result.postingId,
        },
      });
      return {
        id,
        taskNo: t.task_no,
        status: 'done' as const,
        movedQty: qty,
        postingId: result.postingId,
      };
    });
  }

  async cancel(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (!['open', 'in_progress'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `Task ${t.task_no} is ${t.status}`);
      await m.query(
        `UPDATE wms.move_tasks SET status = 'cancelled', cancelled_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: `${t.kind}.cancelled`,
        subjectKind: 'move_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
      });
      return { id, status: 'cancelled' as const };
    });
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<MoveTaskRow> {
    const [t]: MoveTaskRow[] = await m.query(
      `SELECT id, task_no, location_id, kind, sku_id, batch_id, from_bin_id, to_bin_id, state, qty, status
         FROM wms.move_tasks WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Move task ${id} not found`);
    assertLocationInScope(ctx, t.location_id);
    return t;
  }

  /** Destination checks the API blocks on (task.md §7.1): blocked bin, item class. */
  private async checkTarget(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    binId: string,
    skuId: string,
  ): Promise<void> {
    const [row] = await m.query(
      `SELECT b.code, b.status, b.allowed_item_classes AS allowed, s.item_class AS "itemClass", s.code AS "skuCode"
         FROM wms.bins b, wms.skus s
        WHERE b.id = $1 AND b.location_id = $2 AND s.id = $3 AND s.organisation_id = $4`,
      [binId, locationId, skuId, ctx.organisationId],
    );
    if (!row) throw new NotFoundException('Destination bin or SKU not found at this location');
    if (row.status === 'blocked') throw new WmsError('BIN_BLOCKED', `Bin ${row.code} is blocked`);
    const allowed: string[] = row.allowed ?? [];
    if (allowed.length > 0 && !allowed.includes(row.itemClass))
      throw new WmsError(
        'ITEM_CLASS_NOT_ALLOWED',
        `Bin ${row.code} takes ${allowed.join(', ')}; ${row.skuCode} is ${row.itemClass}`,
      );
  }
}
