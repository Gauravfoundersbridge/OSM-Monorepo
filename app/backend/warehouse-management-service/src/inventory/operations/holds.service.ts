import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsHoldScope } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../../common/request-context';
import { OutboxService } from '../../outbox/outbox.service';
import { CreateHoldDto, ListHoldsQuery } from './operations.dto';
import {
  HOLD_COVERS_ITEM,
  loadLocation,
  refreshAndAnnounce,
  requireReason,
  userName,
} from './ops-support';

interface HoldRow {
  id: string;
  organisation_id: string;
  location_id: string | null;
  scope_kind: WmsHoldScope;
  scope_id: string;
  reason_code: string;
  released_at: string | null;
}

/**
 * Holds on a bin, batch, SKU or single position (task.md §7.5, P4-BE-01). Held stock keeps
 * its state but leaves sellable available at once (wms.position_held in the summary), and
 * the change is pushed as `wms.stock.changed`. Release needs a reason.
 */
@Injectable()
export class HoldsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: Ctx, query: ListHoldsQuery) {
    const parsed = parseListQuery(query, ['placed_at', 'released_at', 'scope'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['h.organisation_id = $1', '($2::uuid[] IS NULL OR h.location_id = ANY($2))'];
    const status = query.status ?? 'active';
    if (status === 'active') where.push('h.released_at IS NULL');
    if (status === 'released') where.push('h.released_at IS NOT NULL');
    if (query.scope_kind) {
      params.push(query.scope_kind);
      where.push(`h.scope_kind = $${params.length}`);
    }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(${LABEL} ILIKE $${params.length} OR h.reason_code ILIKE $${params.length})`);
    }
    const order = { placed_at: 'h.placed_at', released_at: 'h.released_at', scope: LABEL }[
      parsed.sort.field
    ];
    const from = `FROM wms.holds h ${JOINS} WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT h.id, h.location_id AS "locationId", l.code AS "locationCode", h.scope_kind AS "scopeKind",
              h.scope_id AS "scopeId", ${LABEL} AS "scopeLabel", h.reason_code AS "reasonCode", rc.label AS "reasonLabel",
              h.note, h.placed_by AS "placedBy", ${userName('h.placed_by')} AS "placedByName", h.placed_at AS "placedAt",
              h.released_by AS "releasedBy", ${userName('h.released_by')} AS "releasedByName",
              h.released_at AS "releasedAt", h.release_reason AS "releaseReason",
              CASE WHEN h.released_at IS NULL THEN (
                SELECT coalesce(sum(i.qty), 0) FROM wms.inventory_items i
                 WHERE i.organisation_id = h.organisation_id AND i.qty > 0 AND i.state = 'available' AND ${HOLD_COVERS_ITEM}
              ) ELSE 0 END::float AS "heldQty",
              CASE WHEN h.released_at IS NULL THEN (
                SELECT coalesce(sum(i.qty), 0) FROM wms.inventory_items i
                 WHERE i.organisation_id = h.organisation_id AND i.qty > 0 AND i.state NOT IN ('dispatched', 'scrapped') AND ${HOLD_COVERS_ITEM}
              ) ELSE 0 END::float AS "onHandQty"
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, h.id LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async place(ctx: Ctx, dto: CreateHoldDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const location = await loadLocation(m, ctx.organisationId, dto.locationId);
      const reasonLabel = await requireReason(m, ctx.organisationId, ['hold'], dto.reasonCode);
      const target = await this.resolveScope(m, ctx, dto.locationId, dto.scopeKind, dto.scopeId);
      let hold: { id: string };
      try {
        [hold] = await m.query(
          `INSERT INTO wms.holds (organisation_id, location_id, scope_kind, scope_id, reason_code, note, placed_by, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7) RETURNING id`,
          [
            ctx.organisationId,
            dto.locationId,
            dto.scopeKind,
            dto.scopeId,
            dto.reasonCode,
            dto.note ?? null,
            ctx.actor.userId,
          ],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new WmsError('HOLD_EXISTS', `${target.label} is already on hold`);
        throw error;
      }
      const skuIds = await this.affectedSkus(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        scopeKind: dto.scopeKind,
        scopeId: dto.scopeId,
      });
      await refreshAndAnnounce(m, this.outbox, ctx.organisationId, dto.locationId, skuIds, {
        reasonCode: 'hold',
        documentKind: 'hold',
        documentId: hold.id,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'hold.placed',
        subjectKind: 'hold',
        subjectId: hold.id,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        after: { scopeKind: dto.scopeKind, scope: target.label, note: dto.note ?? null },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.hold.placed',
        aggregateKind: 'hold',
        aggregateId: hold.id,
        payload: {
          locationId: dto.locationId,
          locationCode: location.code,
          scopeKind: dto.scopeKind,
          scopeId: dto.scopeId,
          reasonCode: dto.reasonCode,
          skuIds,
        },
      });
      return {
        id: hold.id,
        scopeLabel: target.label,
        reasonLabel,
        affectedSkus: skuIds.length,
      };
    });
  }

  async release(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const [hold]: HoldRow[] = await m.query(
        `SELECT id, organisation_id, location_id, scope_kind, scope_id, reason_code, released_at
           FROM wms.holds WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [id, ctx.organisationId],
      );
      if (!hold) throw new NotFoundException(`Hold ${id} not found`);
      if (hold.location_id) assertLocationInScope(ctx, hold.location_id);
      if (hold.released_at) throw new WmsError('INVALID_STATUS', 'Hold is already released');
      await m.query(
        `UPDATE wms.holds SET released_by = $2, released_at = now(), release_reason = $3,
                updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId, reason],
      );
      const locations = hold.location_id
        ? [hold.location_id]
        : (
            await m.query(
              `SELECT DISTINCT location_id FROM wms.inventory_items WHERE organisation_id = $1 AND qty > 0`,
              [ctx.organisationId],
            )
          ).map((r: { location_id: string }) => r.location_id);
      for (const locationId of locations) {
        const skuIds = await this.affectedSkus(m, {
          organisationId: ctx.organisationId,
          locationId,
          scopeKind: hold.scope_kind,
          scopeId: hold.scope_id,
        });
        await refreshAndAnnounce(m, this.outbox, ctx.organisationId, locationId, skuIds, {
          reasonCode: 'hold_release',
          documentKind: 'hold',
          documentId: id,
        });
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: hold.location_id,
        action: 'hold.released',
        subjectKind: 'hold',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
        before: { scopeKind: hold.scope_kind, scopeId: hold.scope_id },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.hold.released',
        aggregateKind: 'hold',
        aggregateId: id,
        payload: {
          locationId: hold.location_id,
          scopeKind: hold.scope_kind,
          scopeId: hold.scope_id,
          reason,
        },
      });
      return { id, released: true };
    });
  }

  /** Validates that the held thing exists at this location and returns a human label. */
  private async resolveScope(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    kind: WmsHoldScope,
    scopeId: string,
  ): Promise<{ label: string }> {
    const sql: Record<WmsHoldScope, string> = {
      bin: `SELECT code AS label FROM wms.bins WHERE id = $1 AND location_id = $2 AND organisation_id = $3`,
      batch: `SELECT bt.batch_no || ' (' || s.code || ')' AS label FROM wms.batches bt JOIN wms.skus s ON s.id = bt.sku_id
               WHERE bt.id = $1 AND bt.organisation_id = $3 AND $2::uuid IS NOT NULL`,
      sku: `SELECT code AS label FROM wms.skus WHERE id = $1 AND organisation_id = $3 AND $2::uuid IS NOT NULL`,
      item: `SELECT s.code || ' in ' || coalesce(b.code, 'no bin') || ' (' || i.state || ')' AS label
               FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id LEFT JOIN wms.bins b ON b.id = i.bin_id
              WHERE i.id = $1 AND i.location_id = $2 AND i.organisation_id = $3 AND i.qty > 0`,
    };
    const [row] = await m.query(sql[kind], [scopeId, locationId, ctx.organisationId]);
    if (!row) throw new NotFoundException(`${kind} ${scopeId} not found at this location`);
    if (kind === 'bin') {
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM wms.inventory_items WHERE bin_id = $1 AND qty > 0`,
        [scopeId],
      );
      if (n === 0) throw new UnprocessableEntityException(`Bin ${row.label} holds no stock`);
    }
    return row;
  }

  private async affectedSkus(
    m: EntityManager,
    h: { organisationId: string; locationId: string; scopeKind: WmsHoldScope; scopeId: string },
  ): Promise<string[]> {
    if (h.scopeKind === 'sku') return [h.scopeId];
    const column = { bin: 'bin_id', batch: 'batch_id', item: 'id' }[h.scopeKind];
    const rows: { sku_id: string }[] = await m.query(
      `SELECT DISTINCT sku_id FROM wms.inventory_items
        WHERE organisation_id = $1 AND location_id = $2 AND ${column} = $3`,
      [h.organisationId, h.locationId, h.scopeId],
    );
    const skus = rows.map((r) => r.sku_id);
    if (h.scopeKind === 'batch' && skus.length === 0) {
      const [batch] = await m.query(`SELECT sku_id FROM wms.batches WHERE id = $1`, [h.scopeId]);
      if (batch) skus.push(batch.sku_id);
    }
    return skus;
  }
}

const JOINS = `LEFT JOIN wms.locations l ON l.id = h.location_id
  LEFT JOIN wms.reason_codes rc ON rc.organisation_id = h.organisation_id AND rc.kind = 'hold' AND rc.code = h.reason_code
  LEFT JOIN wms.bins hb ON h.scope_kind = 'bin' AND hb.id = h.scope_id
  LEFT JOIN wms.batches hbt ON h.scope_kind = 'batch' AND hbt.id = h.scope_id
  LEFT JOIN wms.skus hbs ON hbs.id = hbt.sku_id
  LEFT JOIN wms.skus hs ON h.scope_kind = 'sku' AND hs.id = h.scope_id
  LEFT JOIN wms.inventory_items hi ON h.scope_kind = 'item' AND hi.id = h.scope_id
  LEFT JOIN wms.skus his ON his.id = hi.sku_id
  LEFT JOIN wms.bins hib ON hib.id = hi.bin_id`;

const LABEL = `(CASE h.scope_kind WHEN 'bin' THEN hb.code
  WHEN 'batch' THEN hbt.batch_no || ' (' || hbs.code || ')'
  WHEN 'sku' THEN hs.code || ' · ' || hs.name
  ELSE coalesce(his.code || ' in ' || coalesce(hib.code, 'no bin'), 'position (now empty)') END)`;
