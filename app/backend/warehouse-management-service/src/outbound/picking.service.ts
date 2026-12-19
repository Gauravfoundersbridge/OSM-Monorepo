import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsPicklistCompletedPayload, WmsPicklistShortPickPayload } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { isAllocatable } from '../inventory/allocation/fefo';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { refreshAndAnnounce, requireReason, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import {
  AssignPicklistDto,
  ConfirmPickDto,
  ListCountTasksQuery,
  ListPicklistsQuery,
  PicklistTotesDto,
  ShortPickDto,
} from './outbound.dto';
import {
  loadBinFacts,
  loadPickCandidates,
  loadSkuFacts,
  loadStrategies,
  loadWarehouse,
  nextOutboundNo,
  num,
} from './outbound-support';
import {
  allocationMethod,
  AlternativeCandidate,
  nextStop,
  openQty,
  suggestAlternativeBin,
} from './wave-planner';

const EPS = 1e-9;
const WORKABLE = ['open', 'assigned', 'in_progress'];

export interface PicklistRow {
  id: string;
  picklist_no: string;
  location_id: string;
  wave_id: string;
  kind: string;
  assigned_to: string | null;
  status: string;
  started_at: Date | null;
  order_count: number;
}

export interface LineRow {
  id: string;
  picklist_id: string;
  sequence: number;
  outbound_order_id: string;
  order_id: string;
  order_line_id: string;
  sku_id: string;
  bin_id: string;
  batch_id: string | null;
  reservation_id: string | null;
  qty_to_pick: number;
  qty_picked: number;
  qty_short: number;
  tote_slot: number | null;
  tote_id: string | null;
  status: string;
  skipped_at: Date | null;
}

const LINE_SELECT = `SELECT id, picklist_id, sequence, outbound_order_id, order_id, order_line_id, sku_id, bin_id, batch_id,
    reservation_id, qty_to_pick::float AS qty_to_pick, qty_picked::float AS qty_picked, qty_short::float AS qty_short,
    tote_slot, tote_id, status, skipped_at FROM wms.picklist_lines`;

const state = (l: LineRow) => ({
  id: l.id,
  sequence: l.sequence,
  binId: l.bin_id,
  qtyToPick: l.qty_to_pick,
  qtyPicked: l.qty_picked,
  qtyShort: l.qty_short,
  status: l.status,
  skippedAt: l.skipped_at ? new Date(l.skipped_at) : null,
});
const remaining = (l: LineRow): number => openQty(state(l));

/**
 * Picking (task.md §7.7, P7-BE-03): pick lists, assignment, totes, scan-validated pick
 * confirmation (reserved → picked through the ledger), short picks with a reason (nearest
 * alternative bin, otherwise release + hold + count task + `wms.picklist.short_pick`), skip
 * and next-bin suggestion, completion with `wms.picklist.completed`.
 */
@Injectable()
export class PickingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // ---------------------------------------------------------------- reads
  async list(ctx: Ctx, query: ListPicklistsQuery) {
    const parsed = parseListQuery(
      query,
      ['created_at', 'picklist_no', 'status', 'kind'] as const,
      'ASC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['p.organisation_id = $1', '($2::uuid[] IS NULL OR p.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.wave_id) add('p.wave_id = ?', query.wave_id);
    if (query.status) add('p.status = ?', query.status);
    if (query.kind) add('p.kind = ?', query.kind);
    if (query.state_group === 'open') where.push(`p.status IN ('open', 'assigned', 'in_progress')`);
    if (query.state_group === 'closed') where.push(`p.status IN ('completed', 'cancelled')`);
    if (query.assigned === 'me') add('p.assigned_to = ?', ctx.actor.userId);
    if (query.assigned === 'unassigned') where.push('p.assigned_to IS NULL');
    if (parsed.q) add('(p.picklist_no ILIKE ? OR w.wave_no ILIKE ?)', `%${parsed.q}%`);
    const from = `FROM wms.picklists p JOIN wms.waves w ON w.id = p.wave_id JOIN wms.locations l ON l.id = p.location_id
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = {
      created_at: 'p.created_at',
      picklist_no: 'p.picklist_no',
      status: 'p.status',
      kind: 'p.kind',
    }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT ${PICKLIST_COLUMNS} ${from}
        ORDER BY ${order} ${parsed.sort.direction}, p.picklist_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string, m: EntityManager = this.dataSource.manager) {
    const [pl] = await m.query(
      `SELECT ${PICKLIST_COLUMNS} FROM wms.picklists p JOIN wms.waves w ON w.id = p.wave_id
         JOIN wms.locations l ON l.id = p.location_id WHERE p.id = $1 AND p.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!pl) throw new NotFoundException(`Pick list ${id} not found`);
    assertLocationInScope(ctx, pl.locationId);
    const lines = await m.query(
      `SELECT pl.id, pl.sequence, pl.status, pl.order_id AS "orderId", o.order_no AS "orderNo",
              pl.outbound_order_id AS "outboundOrderId", pl.order_line_id AS "orderLineId",
              pl.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", s.image_url AS "imageUrl",
              pl.bin_id AS "binId", b.code AS "binCode", z.code AS "zoneCode",
              pl.batch_id AS "batchId", bt.batch_no AS "batchNo", bt.expires_on::text AS "expiresOn",
              pl.reservation_id AS "reservationId", pl.qty_to_pick::float AS "qtyToPick",
              pl.qty_picked::float AS "qtyPicked", pl.qty_short::float AS "qtyShort",
              (pl.qty_to_pick - pl.qty_picked - pl.qty_short)::float AS remaining,
              pl.tote_slot AS "toteSlot", t.code AS "toteCode", pl.short_reason AS "shortReason",
              pl.skipped_at AS "skippedAt", pl.picked_at AS "pickedAt", ${userName('pl.picked_by')} AS "pickedByName"
         FROM wms.picklist_lines pl JOIN wms.skus s ON s.id = pl.sku_id JOIN wms.bins b ON b.id = pl.bin_id
         JOIN wms.zones z ON z.id = b.zone_id JOIN wms.outbound_orders o ON o.id = pl.outbound_order_id
         LEFT JOIN wms.batches bt ON bt.id = pl.batch_id LEFT JOIN wms.totes t ON t.id = pl.tote_id
        WHERE pl.picklist_id = $1 ORDER BY pl.sequence, pl.id`,
      [id],
    );
    const totes = await m.query(
      `SELECT id, code, status FROM wms.totes WHERE current_picklist_id = $1 ORDER BY code`,
      [id],
    );
    return { ...pl, lines, totes, next: this.toNext(lines) };
  }

  /** The next bin to visit and the open lines in it (§7.7: one bin at a time). */
  async next(ctx: Ctx, id: string, m?: EntityManager) {
    const detail = await this.get(ctx, id, m);
    return { picklistId: id, status: detail.status, next: detail.next };
  }

  private toNext(
    lines: {
      id: string;
      sequence: number;
      binId: string;
      binCode: string;
      zoneCode: string;
      status: string;
      qtyToPick: number;
      qtyPicked: number;
      qtyShort: number;
      skippedAt: string | Date | null;
    }[],
  ) {
    const stop = nextStop(
      lines.map((l) => ({ ...l, skippedAt: l.skippedAt ? new Date(l.skippedAt) : null })),
    );
    if (!stop) return null;
    const first = lines.find((l) => l.id === stop.lines[0].id)!;
    return {
      binId: stop.binId,
      binCode: first.binCode,
      zoneCode: first.zoneCode,
      lineIds: stop.lines.map((l) => l.id),
      remaining: stop.lines.reduce((s, l) => s + openQty(l), 0),
    };
  }

  // ---------------------------------------------------------------- assignment and totes
  async assign(ctx: Ctx, id: string, dto: AssignPicklistDto) {
    const userId = dto.userId ?? ctx.actor.userId;
    if (userId !== ctx.actor.userId && !ctx.actor.permissions.includes('wms.picking.assign'))
      throw new ForbiddenException('Only a supervisor can assign pick lists to someone else');
    return this.dataSource.transaction(async (m) => {
      const pl = await this.lock(m, ctx, id);
      if (!WORKABLE.includes(pl.status))
        throw new WmsError('INVALID_STATUS', `Pick list ${pl.picklist_no} is ${pl.status}`);
      if (
        pl.assigned_to &&
        pl.assigned_to !== userId &&
        !ctx.actor.permissions.includes('wms.picking.assign')
      )
        throw new WmsError('TASK_CLAIMED', `Pick list ${pl.picklist_no} is already taken`);
      const [user] = await m.query(
        `SELECT display_name FROM wms.user_location_scopes WHERE organisation_id = $1 AND user_id = $2
            AND (location_id IS NULL OR location_id = $3) LIMIT 1`,
        [ctx.organisationId, userId, pl.location_id],
      );
      if (!user) throw new BadRequestException('That user cannot work at this warehouse');
      await m.query(
        `UPDATE wms.picklists SET assigned_to = $2, status = CASE WHEN status = 'open' THEN 'assigned' ELSE status END,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, userId, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pl.location_id,
        action: 'picklist.assigned',
        subjectKind: 'picklist',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: { assignedTo: pl.assigned_to },
        after: { assignedTo: userId },
      });
      return { id, assignedTo: userId, assignedToName: user.display_name as string };
    });
  }

  /** Puts totes on a pick list: cluster slot N → the N-th code; single / batch → the first. */
  async setTotes(ctx: Ctx, id: string, dto: PicklistTotesDto) {
    return this.dataSource.transaction(async (m) => {
      const pl = await this.lock(m, ctx, id);
      if (!WORKABLE.includes(pl.status))
        throw new WmsError('INVALID_STATUS', `Pick list ${pl.picklist_no} is ${pl.status}`);
      this.assertCanWork(ctx, pl);
      const codes = [...new Set(dto.toteCodes)];
      const slots = pl.kind === 'cluster' ? pl.order_count : 1;
      if (codes.length > slots)
        throw new BadRequestException(`This ${pl.kind} pick list takes at most ${slots} tote(s)`);
      const totes: { id: string; code: string; status: string; current_picklist_id: string }[] =
        await m.query(
          `SELECT id, code, status, current_picklist_id FROM wms.totes
            WHERE location_id = $1 AND code = ANY($2) FOR UPDATE`,
          [pl.location_id, codes],
        );
      for (const code of codes) {
        const t = totes.find((x) => x.code === code);
        if (!t) throw new NotFoundException(`Tote ${code} is not at this warehouse`);
        if (t.status === 'inactive' || (t.status === 'in_use' && t.current_picklist_id !== id))
          throw new WmsError('TOTE_IN_USE', `Tote ${code} is ${t.status.replace('_', ' ')}`);
      }
      await m.query(
        `UPDATE wms.totes SET status = 'available', current_picklist_id = NULL, current_order_id = NULL,
                updated_at = now(), version = version + 1
          WHERE current_picklist_id = $1 AND NOT (code = ANY($2))`,
        [id, codes],
      );
      const ordered = codes.map((c) => totes.find((t) => t.code === c)!);
      for (const [i, tote] of ordered.entries()) {
        const slot = i + 1;
        const [order] = await m.query(
          `SELECT DISTINCT order_id FROM wms.picklist_lines WHERE picklist_id = $1 AND ($2::int IS NULL OR tote_slot = $2) LIMIT 2`,
          [id, pl.kind === 'cluster' ? slot : null],
        );
        await m.query(
          `UPDATE wms.totes SET status = 'in_use', current_picklist_id = $2, current_order_id = $3,
                  updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
          [tote.id, id, pl.kind === 'batch' ? null : (order?.order_id ?? null), ctx.actor.userId],
        );
        await m.query(
          `UPDATE wms.picklist_lines SET tote_id = $2, updated_at = now()
            WHERE picklist_id = $1 AND ($3::int IS NULL OR tote_slot = $3)`,
          [id, tote.id, pl.kind === 'cluster' ? slot : null],
        );
      }
      await m.query(`UPDATE wms.picklists SET tote_ids = $2, updated_at = now() WHERE id = $1`, [
        id,
        codes,
      ]);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pl.location_id,
        action: 'picklist.totes',
        subjectKind: 'picklist',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { toteCodes: codes },
      });
      return { id, toteCodes: codes };
    });
  }

  // ---------------------------------------------------------------- pick confirmation
  /**
   * Confirms a pick (§7.7): the scanned bin and item must match (WRONG_BIN / WRONG_SKU); a
   * different batch blocks under strict FEFO and is swapped with a warning otherwise.
   * Without `lineId` the quantity fills the open lines for that bin + SKU in path order
   * (batch pick lists: one scan per bin visit). Posts `pick` reserved → picked.
   */
  async confirm(ctx: Ctx, id: string, dto: ConfirmPickDto) {
    return this.dataSource.transaction(async (m) => {
      const pl = await this.lock(m, ctx, id);
      const prior = await this.prior(m, ctx, dto.clientEventId);
      if (prior) return { picklistId: id, ...prior, replayed: true };
      if (!WORKABLE.includes(pl.status))
        throw new WmsError('INVALID_STATUS', `Pick list ${pl.picklist_no} is ${pl.status}`);
      this.assertCanWork(ctx, pl);
      const wh = await loadWarehouse(m, ctx.organisationId, pl.location_id);
      const lines = await this.lines(m, id);
      const bin = await this.resolveBin(m, pl.location_id, dto);
      const sku = await this.resolveSku(m, ctx.organisationId, dto);
      const open = lines.filter((l) => l.status === 'open' && remaining(l) > EPS);

      let targets: LineRow[];
      if (dto.lineId) {
        const line = lines.find((l) => l.id === dto.lineId);
        if (!line) throw new NotFoundException(`Line ${dto.lineId} is not on this pick list`);
        if (!open.includes(line))
          throw new WmsError('INVALID_STATUS', `Line ${line.sequence} is ${line.status}`);
        if (line.sku_id !== sku.id)
          throw new WmsError('WRONG_SKU', `${sku.code} is not the item for line ${line.sequence}`);
        if (line.bin_id !== bin.id)
          throw new WmsError('WRONG_BIN', `Line ${line.sequence} is not picked from ${bin.code}`);
        targets = [line];
      } else {
        const forSku = open.filter((l) => l.sku_id === sku.id);
        if (forSku.length === 0)
          throw new WmsError('WRONG_SKU', `${sku.code} is not open on this pick list`);
        targets = forSku.filter((l) => l.bin_id === bin.id);
        if (targets.length === 0) {
          const expected = await loadBinFacts(m, [forSku[0].bin_id]);
          throw new WmsError(
            'WRONG_BIN',
            `Pick ${sku.code} from ${expected.get(forSku[0].bin_id)?.code}, not ${bin.code}`,
          );
        }
      }

      const warnings: string[] = [];
      let swapBatch: string | null = null;
      if (dto.batchId && targets.some((t) => t.batch_id !== dto.batchId)) {
        if (wh.strictFefo)
          throw new WmsError(
            'WRONG_BATCH',
            'This warehouse picks strictly FEFO: scan the batch on the pick list',
          );
        const t = targets[0];
        if (targets.length !== 1 || t.qty_picked > 0 || Math.abs(dto.qty - remaining(t)) > EPS)
          throw new WmsError(
            'WRONG_BATCH',
            'A different batch can only replace a whole, untouched line: confirm the line with its full quantity',
          );
        const [batch] = await m.query(
          `SELECT batch_no FROM wms.batches WHERE id = $1 AND sku_id = $2`,
          [dto.batchId, sku.id],
        );
        if (!batch) throw new BadRequestException('That batch does not belong to this SKU');
        swapBatch = dto.batchId;
        warnings.push(`WRONG_BATCH: picked batch ${batch.batch_no} instead of the allocated one`);
      }

      const open_total = targets.reduce((s, l) => s + remaining(l), 0);
      if (dto.qty > open_total + EPS)
        throw new BadRequestException(`Only ${open_total} left to pick here`);
      const portions: { line: LineRow; qty: number }[] = [];
      let left = dto.qty;
      for (const l of targets) {
        if (left <= EPS) break;
        const take = Math.min(remaining(l), left);
        portions.push({ line: l, qty: take });
        left -= take;
      }

      const ledgerLines: LedgerLine[] = [];
      for (const p of portions) {
        const base = { skuId: p.line.sku_id, fromBinId: bin.id, toBinId: bin.id, qty: p.qty };
        if (swapBatch) {
          ledgerLines.push(
            {
              ...base,
              batchId: p.line.batch_id,
              fromState: 'reserved',
              toState: 'available',
              documentLineId: p.line.id,
              note: 'batch swap at pick',
            },
            {
              ...base,
              batchId: swapBatch,
              fromState: 'available',
              toState: 'picked',
              documentLineId: p.line.id,
            },
          );
        } else
          ledgerLines.push({
            ...base,
            batchId: p.line.batch_id,
            fromState: 'reserved',
            toState: 'picked',
            documentLineId: p.line.id,
          });
      }
      const posting = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: pl.location_id,
          reasonCode: 'pick',
          documentKind: 'picklist',
          documentId: pl.picklist_no,
          actorUserId: ctx.actor.userId,
          clientEventId: dto.clientEventId ?? null,
          occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : undefined,
          lines: ledgerLines,
        },
        m,
      );
      if (posting.replayed) return { picklistId: id, replayed: true, postingId: posting.postingId };

      for (const p of portions) {
        await m.query(
          `UPDATE wms.picklist_lines SET qty_picked = qty_picked + $2,
                  status = CASE WHEN qty_picked + $2 + qty_short + 1e-9 >= qty_to_pick
                                THEN CASE WHEN qty_short > 0 THEN 'short' ELSE 'picked' END ELSE 'open' END,
                  batch_id = coalesce($3, batch_id), tote_slot = coalesce($4, tote_slot),
                  picked_at = now(), picked_by = $5, skipped_at = NULL, updated_at = now(), version = version + 1
            WHERE id = $1`,
          [p.line.id, p.qty, swapBatch, dto.toteSlot ?? null, ctx.actor.userId],
        );
        if (p.line.reservation_id)
          await m.query(
            `UPDATE wms.reservations SET picked_qty = picked_qty + $2, batch_id = coalesce($3, batch_id),
                    status = CASE WHEN picked_qty + $2 + 1e-9 >= qty THEN 'picked' ELSE status END,
                    updated_by = $4, updated_at = now(), version = version + 1
              WHERE id = $1`,
            [p.line.reservation_id, p.qty, swapBatch, ctx.actor.userId],
          );
      }
      await this.markStarted(m, ctx, pl, [
        ...new Set(portions.map((p) => p.line.outbound_order_id)),
      ]);
      const completed = await this.finishIfDone(m, ctx, pl);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pl.location_id,
        action: 'picklist.picked',
        subjectKind: 'picklist',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: {
          bin: bin.code,
          sku: sku.code,
          qty: dto.qty,
          lines: portions.map((p) => ({ lineId: p.line.id, qty: p.qty })),
          postingId: posting.postingId,
          warnings,
        },
      });
      const result = {
        postingId: posting.postingId,
        picked: portions.map((p) => ({ lineId: p.line.id, qty: p.qty })),
        warnings,
        completed,
      };
      return {
        picklistId: id,
        replayed: false,
        ...result,
        next: (await this.next(ctx, id, m)).next,
      };
    });
  }

  // ---------------------------------------------------------------- short pick
  /** Same SKU and batch in the nearest other pickable bin (the floor app's offer). */
  async alternatives(ctx: Ctx, id: string, lineId: string) {
    const [pl] = await this.dataSource.query(
      `SELECT id, location_id FROM wms.picklists WHERE id = $1 AND organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!pl) throw new NotFoundException(`Pick list ${id} not found`);
    assertLocationInScope(ctx, pl.location_id);
    const [line] = (await this.dataSource.query(
      `${LINE_SELECT} WHERE id = $1 AND picklist_id = $2`,
      [lineId, id],
    )) as LineRow[];
    if (!line) throw new NotFoundException(`Line ${lineId} is not on this pick list`);
    const options = await this.alternativeOptions(
      this.dataSource.manager,
      ctx,
      pl.location_id,
      line,
    );
    return { lineId, qty: remaining(line), offer: options.best, others: options.others };
  }

  private async alternativeOptions(m: EntityManager, ctx: Ctx, locationId: string, line: LineRow) {
    const candidates =
      (await loadPickCandidates(m, locationId, [line.sku_id])).get(line.sku_id) ?? [];
    const bins = await loadBinFacts(m, [line.bin_id]);
    const from = bins.get(line.bin_id)!;
    const skus = await loadSkuFacts(m, [line.sku_id]);
    const sku = skus.get(line.sku_id)!;
    const method = allocationMethod(sku, await loadStrategies(m, ctx.organisationId, locationId));
    const opts = { fefo: method === 'fefo', minShelfLifeDays: null };
    const best = suggestAlternativeBin(
      {
        binId: line.bin_id,
        zoneId: from.zoneId,
        pickSequence: from.pickSequence,
        batchId: line.batch_id,
      },
      candidates,
      remaining(line),
      opts,
    );
    const others = candidates
      .filter(
        (c) =>
          c.binId !== line.bin_id &&
          c.binId !== best?.binId &&
          (c.batchId ?? null) === (line.batch_id ?? null) &&
          isAllocatable(c, opts),
      )
      .slice(0, 5);
    const view = (c: AlternativeCandidate) => ({
      binId: c.binId,
      binCode: c.binCode,
      batchId: c.batchId,
      qty: c.qty,
    });
    return { best: best ? view(best) : null, others: others.map(view), all: candidates };
  }

  /**
   * Short pick (§7.7). A reason (kind `short_pick`) is required. With `alternativeBinId` the
   * open quantity moves to that bin (same SKU and batch). Otherwise the short is recorded:
   * the reservation releases the short quantity (reserved → available, `wms.stock.released`),
   * those units are held until counted, a count task is opened on the bin and
   * `wms.picklist.short_pick` tells OMS to split, hold or cancel.
   */
  async short(ctx: Ctx, id: string, lineId: string, dto: ShortPickDto) {
    return this.dataSource.transaction(async (m) => {
      const pl = await this.lock(m, ctx, id);
      const prior = await this.prior(m, ctx, dto.clientEventId);
      if (prior) return { picklistId: id, ...prior, replayed: true };
      if (!WORKABLE.includes(pl.status))
        throw new WmsError('INVALID_STATUS', `Pick list ${pl.picklist_no} is ${pl.status}`);
      this.assertCanWork(ctx, pl);
      await requireReason(m, ctx.organisationId, ['short_pick'], dto.reasonCode);
      const [line] = (await m.query(
        `${LINE_SELECT} WHERE id = $1 AND picklist_id = $2 FOR UPDATE`,
        [lineId, id],
      )) as LineRow[];
      if (!line) throw new NotFoundException(`Line ${lineId} is not on this pick list`);
      const open = remaining(line);
      if (line.status !== 'open' || open <= EPS)
        throw new WmsError('INVALID_STATUS', `Line ${line.sequence} is ${line.status}`);
      const shortQty = dto.qty ?? open;
      if (shortQty > open + EPS) throw new BadRequestException(`Only ${open} left on this line`);
      if (dto.clientEventId)
        await m.query(
          `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'short_pick')`,
          [dto.clientEventId, ctx.organisationId],
        );

      const doc = {
        organisationId: ctx.organisationId,
        locationId: pl.location_id,
        documentKind: 'picklist',
        documentId: pl.picklist_no,
        actorUserId: ctx.actor.userId,
      };
      const moveLine = (from: string, to: string, fromState: 'reserved' | 'available') => ({
        skuId: line.sku_id,
        batchId: line.batch_id,
        fromBinId: from,
        toBinId: to,
        fromState,
        toState: fromState === 'reserved' ? ('available' as const) : ('reserved' as const),
        qty: shortQty,
        documentLineId: line.id,
        note: `short pick: ${dto.reasonCode}`,
      });
      const released = await this.ledger.post(
        {
          ...doc,
          reasonCode: 'unreserve',
          lines: [moveLine(line.bin_id, line.bin_id, 'reserved')],
        },
        m,
      );

      let result: Record<string, unknown>;
      const countTask = await this.openCountTask(m, ctx, pl.location_id, line, dto.reasonCode);
      await this.holdMissing(m, ctx, pl, line, dto.reasonCode);
      if (dto.alternativeBinId) {
        const options = await this.alternativeOptions(m, ctx, pl.location_id, line);
        const alt = options.all.find(
          (c) =>
            c.binId === dto.alternativeBinId &&
            (c.batchId ?? null) === (line.batch_id ?? null) &&
            c.qty + EPS >= shortQty,
        );
        if (!alt)
          throw new BadRequestException(
            'That bin does not hold enough of this SKU and batch to pick from',
          );
        await this.ledger.post(
          { ...doc, reasonCode: 'reserve', lines: [moveLine(alt.binId, alt.binId, 'available')] },
          m,
        );
        const moved = await this.relocate(m, ctx, line, shortQty, alt.binId);
        result = {
          outcome: 'relocated',
          binId: alt.binId,
          binCode: alt.binCode,
          lineId: moved,
          countTaskId: countTask.id,
        };
      } else {
        await this.shrinkReservation(m, ctx, line.reservation_id, shortQty);
        await m.query(
          `UPDATE wms.picklist_lines SET qty_short = qty_short + $2, short_reason = $3,
                  status = CASE WHEN qty_picked + qty_short + $2 + 1e-9 >= qty_to_pick THEN 'short' ELSE 'open' END,
                  updated_at = now(), version = version + 1 WHERE id = $1`,
          [line.id, shortQty, dto.reasonCode],
        );
        await m.query(
          `UPDATE wms.outbound_orders SET has_short = true, updated_at = now() WHERE id = $1`,
          [line.outbound_order_id],
        );
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.stock.released',
          aggregateKind: 'order_line',
          aggregateId: line.order_line_id,
          payload: {
            reservationId: line.reservation_id,
            locationId: pl.location_id,
            skuId: line.sku_id,
            qty: shortQty,
            reason: `short_pick:${dto.reasonCode}`,
            status: 'released',
          },
        });
        const payload: WmsPicklistShortPickPayload = {
          picklistId: id,
          picklistNo: pl.picklist_no,
          waveId: pl.wave_id,
          locationId: pl.location_id,
          orderId: line.order_id,
          orderLineId: line.order_line_id,
          skuId: line.sku_id,
          binId: line.bin_id,
          batchId: line.batch_id,
          qtyShort: shortQty,
          reasonCode: dto.reasonCode,
          countTaskId: countTask.id,
          reservationId: line.reservation_id,
        };
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.picklist.short_pick',
          aggregateKind: 'picklist',
          aggregateId: id,
          payload: payload as unknown as Record<string, unknown>,
        });
        result = { outcome: 'short', qtyShort: shortQty, countTaskId: countTask.id };
      }
      await refreshAndAnnounce(m, this.outbox, ctx.organisationId, pl.location_id, [line.sku_id], {
        reasonCode: 'short_pick',
        documentKind: 'picklist',
        documentId: pl.picklist_no,
      });
      await this.markStarted(m, ctx, pl, [line.outbound_order_id]);
      const completed = await this.finishIfDone(m, ctx, pl);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pl.location_id,
        action: 'picklist.short_pick',
        subjectKind: 'picklist',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        after: {
          lineId,
          qty: shortQty,
          note: dto.note ?? null,
          postingId: released.postingId,
          ...result,
        },
      });
      const out = { ...result, postingId: released.postingId, completed };
      if (dto.clientEventId)
        await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
          dto.clientEventId,
          JSON.stringify(out),
        ]);
      return { picklistId: id, replayed: false, ...out, next: (await this.next(ctx, id, m)).next };
    });
  }

  /** Skip and return (§11 pick flow): the line moves behind the other open lines. */
  async skip(ctx: Ctx, id: string, lineId: string) {
    return this.dataSource.transaction(async (m) => {
      const pl = await this.lock(m, ctx, id);
      if (!WORKABLE.includes(pl.status))
        throw new WmsError('INVALID_STATUS', `Pick list ${pl.picklist_no} is ${pl.status}`);
      this.assertCanWork(ctx, pl);
      const updated = await m.query(
        `UPDATE wms.picklist_lines SET skipped_at = now(), updated_at = now() WHERE id = $1 AND picklist_id = $2 AND status = 'open' RETURNING id`,
        [lineId, id],
      );
      if ((Array.isArray(updated[0]) ? updated[0] : updated).length === 0)
        throw new WmsError('INVALID_STATUS', 'Only an open line can be skipped');
      return { picklistId: id, next: (await this.next(ctx, id, m)).next };
    });
  }

  // ---------------------------------------------------------------- count tasks
  async listCountTasks(ctx: Ctx, query: ListCountTasksQuery) {
    const parsed = parseListQuery(query, ['created_at', 'task_no', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['c.organisation_id = $1', '($2::uuid[] IS NULL OR c.location_id = ANY($2))'];
    for (const [col, v] of [
      ['c.status', query.status],
      ['c.source', query.source],
    ] as const)
      if (v) {
        params.push(v);
        where.push(`${col} = $${params.length}`);
      }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(c.task_no ILIKE $${params.length} OR b.code ILIKE $${params.length})`);
    }
    const from = `FROM wms.count_tasks c JOIN wms.bins b ON b.id = c.bin_id JOIN wms.locations l ON l.id = c.location_id
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'c.created_at', task_no: 'c.task_no', status: 'c.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT c.id, c.task_no AS "taskNo", c.location_id AS "locationId", l.code AS "locationCode", c.bin_id AS "binId",
              b.code AS "binCode", c.source, c.source_ref AS "sourceRef", c.reason_code AS "reasonCode", c.status,
              c.assigned_to AS "assignedTo", c.note, c.created_at AS "createdAt"
       ${from} ORDER BY ${order} ${parsed.sort.direction}, c.task_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  // ---------------------------------------------------------------- OMS cancel after release
  /**
   * Cancels the open pick lines of one order (OMS cancel / deallocate after the wave was
   * released): open quantity goes back reserved → available and its reservation is released.
   * Units already picked stay `picked` in the tote for put-back / unpack (P8).
   */
  async cancelOrderLines(m: EntityManager, ctx: Ctx, outboundOrderId: string, reason: string) {
    const lines = (await m.query(
      `${LINE_SELECT} WHERE outbound_order_id = $1 AND status = 'open' ORDER BY picklist_id, sequence FOR UPDATE`,
      [outboundOrderId],
    )) as LineRow[];
    const picklists = new Map<string, PicklistRow>();
    let picked = 0;
    for (const line of lines) {
      if (!picklists.has(line.picklist_id))
        picklists.set(line.picklist_id, await this.lock(m, ctx, line.picklist_id));
      const pl = picklists.get(line.picklist_id)!;
      const open = remaining(line);
      picked += line.qty_picked;
      if (open > EPS) {
        await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: pl.location_id,
            reasonCode: 'unreserve',
            documentKind: 'picklist',
            documentId: pl.picklist_no,
            actorUserId: ctx.actor.userId,
            lines: [
              {
                skuId: line.sku_id,
                batchId: line.batch_id,
                fromBinId: line.bin_id,
                toBinId: line.bin_id,
                fromState: 'reserved',
                toState: 'available',
                qty: open,
                documentLineId: line.id,
                note: reason,
              },
            ],
          },
          m,
        );
        await this.shrinkReservation(m, ctx, line.reservation_id, open, reason);
      }
      await m.query(
        `UPDATE wms.picklist_lines SET status = 'cancelled', updated_at = now(), version = version + 1 WHERE id = $1`,
        [line.id],
      );
    }
    for (const pl of picklists.values()) await this.finishIfDone(m, ctx, pl);
    const [{ total }] = await m.query(
      `SELECT coalesce(sum(qty_picked), 0)::float AS total FROM wms.picklist_lines WHERE outbound_order_id = $1`,
      [outboundOrderId],
    );
    return { cancelledLines: lines.length, pickedUnits: Math.max(picked, total) };
  }

  // ---------------------------------------------------------------- internals
  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<PicklistRow> {
    const [pl] = await m.query(
      `SELECT id, picklist_no, location_id, wave_id, kind, assigned_to, status, started_at, order_count
         FROM wms.picklists WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!pl) throw new NotFoundException(`Pick list ${id} not found`);
    assertLocationInScope(ctx, pl.location_id);
    return pl;
  }

  private async lines(m: EntityManager, picklistId: string): Promise<LineRow[]> {
    return m.query(`${LINE_SELECT} WHERE picklist_id = $1 ORDER BY sequence, id FOR UPDATE`, [
      picklistId,
    ]);
  }

  private assertCanWork(ctx: Ctx, pl: PicklistRow): void {
    if (
      pl.assigned_to &&
      pl.assigned_to !== ctx.actor.userId &&
      !ctx.actor.permissions.includes('wms.picking.assign')
    )
      throw new WmsError('TASK_CLAIMED', `Pick list ${pl.picklist_no} is assigned to someone else`);
  }

  /** A replayed scan returns what the first one did (task.md §7.9). */
  private async prior(m: EntityManager, ctx: Ctx, clientEventId?: string) {
    if (!clientEventId) return null;
    const [row] = await m.query(
      `SELECT result FROM wms.idempotency_keys WHERE client_event_id = $1 AND organisation_id = $2`,
      [clientEventId, ctx.organisationId],
    );
    return row?.result ? (row.result as Record<string, unknown>) : null;
  }

  private async resolveBin(
    m: EntityManager,
    locationId: string,
    dto: { binId?: string; binCode?: string },
  ): Promise<{ id: string; code: string }> {
    if (!dto.binId && !dto.binCode)
      throw new BadRequestException('Scan the bin (binId or binCode)');
    const [bin] = await m.query(
      `SELECT id, code FROM wms.bins WHERE location_id = $1
          AND (($2::uuid IS NOT NULL AND id = $2) OR ($3::text IS NOT NULL AND (code = upper($3) OR barcode = $3)))`,
      [locationId, dto.binId ?? null, dto.binCode ?? null],
    );
    if (!bin)
      throw new WmsError('WRONG_BIN', `Bin ${dto.binCode ?? dto.binId} is not at this warehouse`);
    return bin;
  }

  private async resolveSku(
    m: EntityManager,
    organisationId: string,
    dto: { skuId?: string; barcode?: string },
  ): Promise<{ id: string; code: string }> {
    if (!dto.skuId && !dto.barcode)
      throw new BadRequestException('Scan the item (skuId or barcode)');
    const [sku] = await m.query(
      `SELECT s.id, s.code FROM wms.skus s WHERE s.organisation_id = $1 AND (
          ($2::uuid IS NOT NULL AND s.id = $2) OR
          ($3::text IS NOT NULL AND (s.code = $3 OR EXISTS (
            SELECT 1 FROM wms.sku_barcodes sb WHERE sb.sku_id = s.id AND sb.barcode = $3))))
        LIMIT 1`,
      [organisationId, dto.skuId ?? null, dto.barcode ?? null],
    );
    if (!sku) throw new WmsError('WRONG_SKU', `Unknown item ${dto.barcode ?? dto.skuId}`);
    return sku;
  }

  /** Picking started: list in progress, wave picking, orders picking. */
  private async markStarted(m: EntityManager, ctx: Ctx, pl: PicklistRow, orderIds: string[]) {
    await m.query(
      `UPDATE wms.picklists SET status = 'in_progress', started_at = coalesce(started_at, now()),
              assigned_to = coalesce(assigned_to, $2), updated_at = now(), version = version + 1
        WHERE id = $1 AND status IN ('open', 'assigned')`,
      [pl.id, ctx.actor.userId],
    );
    await m.query(
      `UPDATE wms.waves SET status = 'picking', updated_at = now(), version = version + 1 WHERE id = $1 AND status = 'released'`,
      [pl.wave_id],
    );
    await m.query(
      `UPDATE wms.outbound_orders SET status = 'picking', updated_at = now(), version = version + 1
        WHERE id = ANY($1) AND status = 'waved'`,
      [orderIds],
    );
  }

  /** Completes the list once nothing is open; then orders and the wave roll up to `picked`. */
  private async finishIfDone(m: EntityManager, ctx: Ctx, pl: PicklistRow): Promise<boolean> {
    const [{ open, active }] = await m.query(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status <> 'cancelled')::int AS active
         FROM wms.picklist_lines WHERE picklist_id = $1`,
      [pl.id],
    );
    if (open > 0) return false;
    const status = active === 0 ? 'cancelled' : 'completed';
    await m.query(
      `UPDATE wms.picklists SET status = $2, completed_at = now(),
              duration_s = CASE WHEN started_at IS NULL THEN NULL ELSE extract(epoch FROM now() - started_at)::int END,
              bin_visits = (SELECT count(DISTINCT bin_id) FROM wms.picklist_lines
                             WHERE picklist_id = $1 AND (qty_picked > 0 OR qty_short > 0)),
              updated_at = now(), version = version + 1
        WHERE id = $1`,
      [pl.id, status],
    );
    // Totes stay in use: the goods go with them to packing (P8 frees them).
    const rows: {
      order_id: string;
      order_line_id: string;
      sku_id: string;
      picked: number;
      short: number;
    }[] = await m.query(
      `SELECT order_id, order_line_id, sku_id, sum(qty_picked)::float AS picked, sum(qty_short)::float AS short
         FROM wms.picklist_lines WHERE picklist_id = $1 GROUP BY 1, 2, 3 ORDER BY 1, 2`,
      [pl.id],
    );
    const orders = new Map<string, WmsPicklistCompletedPayload['orders'][number]>();
    for (const r of rows) {
      const o = orders.get(r.order_id) ?? { orderId: r.order_id, lines: [] };
      o.lines.push({
        orderLineId: r.order_line_id,
        skuId: r.sku_id,
        qtyPicked: num(r.picked),
        qtyShort: num(r.short),
      });
      orders.set(r.order_id, o);
    }
    if (status === 'completed') {
      const payload: WmsPicklistCompletedPayload = {
        picklistId: pl.id,
        picklistNo: pl.picklist_no,
        waveId: pl.wave_id,
        locationId: pl.location_id,
        orders: [...orders.values()],
        shortLines: rows.filter((r) => num(r.short) > 0).length,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.picklist.completed',
        aggregateKind: 'picklist',
        aggregateId: pl.id,
        payload: payload as unknown as Record<string, unknown>,
      });
    }
    await m.query(
      `UPDATE wms.outbound_orders o SET status = 'picked', updated_at = now(), version = version + 1
        WHERE o.id IN (SELECT outbound_order_id FROM wms.picklist_lines WHERE picklist_id = $1)
          AND o.status IN ('waved', 'picking')
          AND NOT EXISTS (SELECT 1 FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id AND x.status = 'open')`,
      [pl.id],
    );
    await m.query(
      `UPDATE wms.waves w SET status = 'picked', updated_at = now(), version = version + 1
        WHERE w.id = $1 AND w.status IN ('released', 'picking')
          AND NOT EXISTS (SELECT 1 FROM wms.picklists p WHERE p.wave_id = w.id AND p.status NOT IN ('completed', 'cancelled'))`,
      [pl.wave_id],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: pl.location_id,
      action: `picklist.${status}`,
      subjectKind: 'picklist',
      subjectId: pl.id,
      actorUserId: ctx.actor.userId,
      after: { orders: orders.size },
    });
    return status === 'completed';
  }

  /**
   * Gives back `by` units of a pinned reservation: fully released when nothing was picked
   * and nothing is left; `picked` when what is left has all been picked.
   */
  private async shrinkReservation(
    m: EntityManager,
    ctx: Ctx,
    reservationId: string | null,
    by: number,
    reason = 'short_pick',
  ) {
    if (!reservationId) return;
    const [r] = await m.query(
      `SELECT id, qty::float AS qty, picked_qty::float AS picked, status, location_id, sku_id
         FROM wms.reservations WHERE id = $1 FOR UPDATE`,
      [reservationId],
    );
    if (!r || r.status !== 'active') return;
    const left = r.qty - by;
    if (left <= EPS && r.picked <= EPS)
      await m.query(
        `UPDATE wms.reservations SET status = 'released', released_at = now(), release_reason = $2,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [reservationId, reason, ctx.actor.userId],
      );
    else
      await m.query(
        `UPDATE wms.reservations SET qty = $2, status = CASE WHEN picked_qty + 1e-9 >= $2 THEN 'picked' ELSE status END,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [reservationId, Math.max(left, r.picked), ctx.actor.userId],
      );
    await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
      ctx.organisationId,
      r.location_id,
      r.sku_id,
    ]);
  }

  /** Moves the open part of a line to another bin; returns the line now holding it. */
  private async relocate(
    m: EntityManager,
    ctx: Ctx,
    line: LineRow,
    qty: number,
    binId: string,
  ): Promise<string> {
    const whole =
      line.qty_picked <= EPS && line.qty_short <= EPS && Math.abs(remaining(line) - qty) <= EPS;
    if (whole) {
      await m.query(
        `UPDATE wms.picklist_lines SET bin_id = $2, skipped_at = NULL, updated_at = now(), version = version + 1 WHERE id = $1`,
        [line.id, binId],
      );
      if (line.reservation_id)
        await m.query(
          `UPDATE wms.reservations SET bin_id = $2, updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
          [line.reservation_id, binId, ctx.actor.userId],
        );
      return line.id;
    }
    await m.query(
      `UPDATE wms.picklist_lines SET qty_to_pick = qty_to_pick - $2,
              status = CASE WHEN qty_picked + qty_short + 1e-9 >= qty_to_pick - $2
                            THEN CASE WHEN qty_short > 0 THEN 'short' ELSE 'picked' END ELSE 'open' END,
              updated_at = now(), version = version + 1 WHERE id = $1`,
      [line.id, qty],
    );
    let reservationId: string | null = null;
    if (line.reservation_id) {
      await this.shrinkReservation(m, ctx, line.reservation_id, qty, 'moved to another bin');
      const [r] = await m.query(
        `INSERT INTO wms.reservations (organisation_id, location_id, sku_id, batch_id, bin_id, qty, owner_kind, owner_id,
            status, expires_at, created_by, updated_by)
         SELECT organisation_id, location_id, sku_id, batch_id, $2, $3, owner_kind, owner_id, 'active', NULL, $4, $4
           FROM wms.reservations WHERE id = $1 RETURNING id`,
        [line.reservation_id, binId, qty, ctx.actor.userId],
      );
      reservationId = r.id;
    }
    const [added] = await m.query(
      `INSERT INTO wms.picklist_lines (organisation_id, picklist_id, sequence, outbound_order_id, order_id, order_line_id,
          sku_id, bin_id, batch_id, reservation_id, qty_to_pick, tote_slot, tote_id)
       SELECT organisation_id, picklist_id, sequence, outbound_order_id, order_id, order_line_id, sku_id, $2, batch_id,
              $3, $4, tote_slot, tote_id FROM wms.picklist_lines WHERE id = $1 RETURNING id`,
      [line.id, binId, reservationId, qty],
    );
    return added.id;
  }

  /** One open short-pick count task per bin; later shorts on the bin join it. */
  private async openCountTask(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    line: LineRow,
    reasonCode: string,
  ): Promise<{ id: string; taskNo: string; created: boolean }> {
    const [existing] = await m.query(
      `SELECT id, task_no FROM wms.count_tasks
        WHERE bin_id = $1 AND source = 'short_pick' AND status IN ('open', 'in_progress') FOR UPDATE`,
      [line.bin_id],
    );
    if (existing) return { id: existing.id, taskNo: existing.task_no, created: false };
    const [loc] = await m.query(`SELECT code FROM wms.locations WHERE id = $1`, [locationId]);
    const taskNo = await nextOutboundNo(m, 'count_task_no_seq', 'CT', loc.code);
    const [row] = await m.query(
      `INSERT INTO wms.count_tasks (organisation_id, task_no, location_id, bin_id, source, source_ref, reason_code, note,
          created_by, updated_by)
       VALUES ($1, $2, $3, $4, 'short_pick', $5, $6, $7, $8, $8) RETURNING id`,
      [
        ctx.organisationId,
        taskNo,
        locationId,
        line.bin_id,
        line.id,
        reasonCode,
        `Short pick on order ${line.order_id}`,
        ctx.actor.userId,
      ],
    );
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType: 'wms.count_task.created',
      aggregateKind: 'count_task',
      aggregateId: row.id,
      payload: {
        countTaskId: row.id,
        taskNo,
        locationId,
        binId: line.bin_id,
        source: 'short_pick',
        sourceRef: line.id,
      },
    });
    return { id: row.id, taskNo, created: true };
  }

  /**
   * The units the picker could not find went back to `available` in the bin; hold that
   * position so it is neither sold nor allocated until the count settles it (P9).
   */
  private async holdMissing(
    m: EntityManager,
    ctx: Ctx,
    pl: PicklistRow,
    line: LineRow,
    reasonCode: string,
  ) {
    const [item] = await m.query(
      `SELECT id FROM wms.inventory_items WHERE location_id = $1 AND bin_id = $2 AND sku_id = $3
          AND batch_id IS NOT DISTINCT FROM $4 AND state = 'available'`,
      [pl.location_id, line.bin_id, line.sku_id, line.batch_id],
    );
    if (!item) return;
    await m.query(
      `INSERT INTO wms.holds (organisation_id, location_id, scope_kind, scope_id, reason_code, note, placed_by, created_by, updated_by)
       VALUES ($1, $2, 'item', $3, $4, $5, $6, $6, $6) ON CONFLICT DO NOTHING`,
      [
        ctx.organisationId,
        pl.location_id,
        item.id,
        reasonCode,
        `Short pick on ${pl.picklist_no}: held until the bin is counted`,
        ctx.actor.userId,
      ],
    );
  }
}

const PICKLIST_COLUMNS = `p.id, p.picklist_no AS "picklistNo", p.kind, p.status, p.location_id AS "locationId", l.code AS "locationCode",
  p.wave_id AS "waveId", w.wave_no AS "waveNo", p.assigned_to AS "assignedTo", ${userName('p.assigned_to')} AS "assignedToName",
  p.tote_ids AS "toteCodes", p.order_count AS "orderCount", p.line_count AS "lineCount", p.unit_count::float AS "unitCount",
  (SELECT coalesce(sum(x.qty_picked), 0) FROM wms.picklist_lines x WHERE x.picklist_id = p.id)::float AS "unitsPicked",
  (SELECT coalesce(sum(x.qty_short), 0) FROM wms.picklist_lines x WHERE x.picklist_id = p.id)::float AS "unitsShort",
  (SELECT count(DISTINCT x.bin_id) FROM wms.picklist_lines x WHERE x.picklist_id = p.id)::int AS "binCount",
  p.started_at AS "startedAt", p.completed_at AS "completedAt", p.bin_visits AS "binVisits", p.duration_s AS "durationS",
  p.flagged_at AS "flaggedAt", p.flag_reason AS "flagReason", p.created_at AS "createdAt", p.version`;
