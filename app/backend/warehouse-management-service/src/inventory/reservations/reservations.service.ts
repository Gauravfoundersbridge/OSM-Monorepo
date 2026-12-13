import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { assertLocationInScope, Ctx, systemCtx } from '../../common/request-context';
import { OutboxService } from '../../outbox/outbox.service';
import { allocate, Candidate } from '../allocation/fefo';
import { Reservation, ReservationOwnerKind } from '../entities/reservation.entity';
import { LedgerService } from '../ledger/ledger.service';

export interface ReserveInput {
  locationId: string;
  skuId: string;
  qty: number;
  ownerKind: ReservationOwnerKind;
  ownerId: string;
  expiresAt?: Date | null;
}

/**
 * Reservations (task.md §7.4, P3-BE-05). A normal reservation is a claim on the location's
 * sellable available quantity (no bin, no ledger row). At strict-FEFO locations the claim is
 * pinned to bins/batches by FEFO and moved available → reserved through the ledger.
 */
@Injectable()
export class ReservationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(
      () => void this.expireDue().catch((e) => this.logger.error(e)),
      60_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Available to promise = sellable available − open unpinned claims. */
  async availability(ctx: Ctx, skuIds: string[], locationId?: string) {
    if (locationId) assertLocationInScope(ctx, locationId);
    const scope = locationId ? [locationId] : ctx.actor.locationIds;
    return this.dataSource.query(
      `SELECT ss.sku_id AS "skuId", s.code AS "skuCode", ss.location_id AS "locationId", l.code AS "locationCode",
              ss.sellable_available_qty::float AS "sellableAvailable", ss.reserved_unpinned_qty::float AS "reservedUnpinned",
              ss.reserved_qty::float AS "reservedPinned",
              greatest(ss.sellable_available_qty - ss.reserved_unpinned_qty, 0)::float AS "availableToPromise",
              (ss.reserved_unpinned_qty > ss.sellable_available_qty) AS "negativeRisk"
         FROM wms.stock_summary ss JOIN wms.skus s ON s.id = ss.sku_id JOIN wms.locations l ON l.id = ss.location_id
        WHERE ss.organisation_id = $1 AND ss.sku_id = ANY($2) AND ($3::uuid[] IS NULL OR ss.location_id = ANY($3))
        ORDER BY s.code, l.code`,
      [ctx.organisationId, skuIds, scope],
    );
  }

  async reserve(ctx: Ctx, input: ReserveInput): Promise<Reservation[]> {
    assertLocationInScope(ctx, input.locationId);
    return this.dataSource.transaction(async (m) => {
      // Idempotent per owner + SKU: a retry returns what is already held.
      const existing = await m.getRepository(Reservation).find({
        where: {
          organisationId: ctx.organisationId,
          ownerKind: input.ownerKind,
          ownerId: input.ownerId,
          skuId: input.skuId,
          status: 'active',
        },
      });
      if (existing.length) return existing;

      const [profile] = await m.query(
        `SELECT p.strict_fefo, p.reservation_expiry_hours, l.kind, l.status, l.is_sellable
           FROM wms.locations l LEFT JOIN wms.warehouse_profiles p ON p.location_id = l.id
          WHERE l.id = $1 AND l.organisation_id = $2`,
        [input.locationId, ctx.organisationId],
      );
      if (!profile) throw new NotFoundException(`Location ${input.locationId} not found`);
      if (!profile.is_sellable || profile.status !== 'active')
        throw new UnprocessableEntityException('Reservations need an active, sellable location');
      const expiresAt =
        input.expiresAt === undefined
          ? new Date(Date.now() + (profile.reservation_expiry_hours ?? 24) * 3_600_000)
          : input.expiresAt;

      // Serialise reservations for this SKU + location on the summary row (no oversell).
      // Lock first, then recompute: the refresh must run in a statement that starts after the
      // lock is held, or it would write a snapshot taken before a concurrent reservation.
      await m.query(
        `INSERT INTO wms.stock_summary (organisation_id, location_id, sku_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [ctx.organisationId, input.locationId, input.skuId],
      );
      await m.query(
        `SELECT 1 FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2 FOR UPDATE`,
        [input.locationId, input.skuId],
      );
      const again = await m.getRepository(Reservation).find({
        where: {
          organisationId: ctx.organisationId,
          ownerKind: input.ownerKind,
          ownerId: input.ownerId,
          skuId: input.skuId,
          status: 'active',
        },
      });
      if (again.length) return again;
      await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
        ctx.organisationId,
        input.locationId,
        input.skuId,
      ]);
      const [summary] = await m.query(
        `SELECT sellable_available_qty::float AS sellable, reserved_unpinned_qty::float AS claimed
           FROM wms.stock_summary WHERE location_id = $1 AND sku_id = $2`,
        [input.locationId, input.skuId],
      );
      const atp = Math.max((summary?.sellable ?? 0) - (summary?.claimed ?? 0), 0);
      if (atp + 1e-9 < input.qty)
        throw new WmsError(
          'INSUFFICIENT_AVAILABLE',
          `Only ${atp} available to promise, ${input.qty} requested`,
        );

      const base = {
        organisationId: ctx.organisationId,
        locationId: input.locationId,
        skuId: input.skuId,
        ownerKind: input.ownerKind,
        ownerId: input.ownerId,
        expiresAt,
        createdBy: ctx.actor.userId,
        updatedBy: ctx.actor.userId,
      };
      let rows: Reservation[];
      if (profile.strict_fefo) rows = await this.reservePinned(m, ctx, input, base);
      else
        rows = [
          await m
            .getRepository(Reservation)
            .save(m.getRepository(Reservation).create({ ...base, qty: input.qty })),
        ];

      await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
        ctx.organisationId,
        input.locationId,
        input.skuId,
      ]);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: input.locationId,
        action: 'reservation.created',
        subjectKind: input.ownerKind,
        subjectId: rows[0].id,
        actorUserId: ctx.actor.userId,
        after: {
          ownerId: input.ownerId,
          skuId: input.skuId,
          qty: input.qty,
          pinned: Boolean(profile.strict_fefo),
        },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.stock.reserved',
        aggregateKind: input.ownerKind,
        aggregateId: input.ownerId,
        payload: {
          locationId: input.locationId,
          skuId: input.skuId,
          qty: input.qty,
          reservationIds: rows.map((r) => r.id),
        },
      });
      return rows;
    });
  }

  private async reservePinned(
    m: EntityManager,
    ctx: Ctx,
    input: ReserveInput,
    base: Partial<Reservation>,
  ): Promise<Reservation[]> {
    const [sku] = await m.query(
      `SELECT is_expiry_tracked, min_shelf_life_days FROM wms.skus WHERE id = $1`,
      [input.skuId],
    );
    const candidates: Candidate[] = await m.query(
      `SELECT i.bin_id AS "binId", i.batch_id AS "batchId", i.qty::float AS qty, bt.expires_on::text AS "expiresOn",
              bt.received_on::text AS "receivedOn", bt.status AS "batchStatus", b.pick_sequence AS "pickSequence",
              z.kind AS "zoneKind", b.status AS "binStatus", (b.is_pickable AND z.is_sellable_zone AND z.status = 'active') AS "isPickable"
         FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id JOIN wms.zones z ON z.id = b.zone_id
         LEFT JOIN wms.batches bt ON bt.id = i.batch_id
        WHERE i.location_id = $1 AND i.sku_id = $2 AND i.state = 'available' AND i.qty > 0
          AND NOT wms.position_held(i.organisation_id, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)`,
      [input.locationId, input.skuId],
    );
    const plan = allocate(candidates, input.qty, {
      fefo: true,
      minShelfLifeDays: sku?.is_expiry_tracked ? sku.min_shelf_life_days : null,
    });
    if (plan.shortQty > 0)
      throw new WmsError(
        'INSUFFICIENT_AVAILABLE',
        `FEFO could pin only ${input.qty - plan.shortQty} of ${input.qty}`,
      );
    const rows: Reservation[] = [];
    for (const line of plan.lines)
      rows.push(
        await m
          .getRepository(Reservation)
          .save(
            m
              .getRepository(Reservation)
              .create({ ...base, binId: line.binId, batchId: line.batchId, qty: line.qty }),
          ),
      );
    await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: input.locationId,
        reasonCode: 'reserve',
        documentKind: 'reservation',
        documentId: `${input.ownerKind}:${input.ownerId}`,
        actorUserId: ctx.actor.userId,
        lines: plan.lines.map((l) => ({
          skuId: input.skuId,
          batchId: l.batchId,
          fromBinId: l.binId,
          toBinId: l.binId,
          fromState: 'available',
          toState: 'reserved',
          qty: l.qty,
        })),
      },
      m,
    );
    return rows;
  }

  async release(
    ctx: Ctx,
    id: string,
    reason: string,
    status: 'released' | 'expired' = 'released',
    manager?: EntityManager,
  ): Promise<Reservation> {
    const run = async (m: EntityManager): Promise<Reservation> => {
      const r = await m.getRepository(Reservation).findOne({
        where: { id, organisationId: ctx.organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!r) throw new NotFoundException(`Reservation ${id} not found`);
      assertLocationInScope(ctx, r.locationId);
      if (r.status !== 'active')
        throw new UnprocessableEntityException(`Reservation is ${r.status}`);
      const open = r.qty - r.pickedQty;
      if (r.binId && open > 0)
        await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: r.locationId,
            reasonCode: 'unreserve',
            documentKind: 'reservation',
            documentId: `${r.ownerKind}:${r.ownerId}`,
            actorUserId: ctx.actor.userId,
            lines: [
              {
                skuId: r.skuId,
                batchId: r.batchId,
                fromBinId: r.binId,
                toBinId: r.binId,
                fromState: 'reserved',
                toState: 'available',
                qty: open,
              },
            ],
          },
          m,
        );
      Object.assign(r, {
        status,
        releasedAt: new Date(),
        releaseReason: reason,
        updatedBy: ctx.actor.userId,
      });
      const saved = await m.getRepository(Reservation).save(r);
      await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
        ctx.organisationId,
        r.locationId,
        r.skuId,
      ]);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: r.locationId,
        action: `reservation.${status}`,
        subjectKind: r.ownerKind,
        subjectId: r.id,
        actorUserId: ctx.actor.userId,
        reason,
        after: { qty: open },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.stock.released',
        aggregateKind: r.ownerKind,
        aggregateId: r.ownerId,
        payload: {
          reservationId: r.id,
          locationId: r.locationId,
          skuId: r.skuId,
          qty: open,
          reason,
          status,
        },
      });
      return saved;
    };
    return manager ? run(manager) : this.dataSource.transaction(run);
  }

  /** Releases every active reservation for an owner (e.g. order cancelled). */
  async releaseOwner(ctx: Ctx, ownerKind: ReservationOwnerKind, ownerId: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const rows = await m.getRepository(Reservation).find({
        where: { organisationId: ctx.organisationId, ownerKind, ownerId, status: 'active' },
      });
      const out: Reservation[] = [];
      for (const r of rows) out.push(await this.release(ctx, r.id, reason, 'released', m));
      return out;
    });
  }

  async list(
    ctx: Ctx,
    filter: {
      location_id?: string;
      sku_id?: string;
      owner_id?: string;
      status?: string;
      page: number;
      pageSize: number;
    },
  ) {
    const params: unknown[] = [
      ctx.organisationId,
      filter.location_id ? [filter.location_id] : ctx.actor.locationIds,
    ];
    if (filter.location_id) assertLocationInScope(ctx, filter.location_id);
    const where = ['r.organisation_id = $1', '($2::uuid[] IS NULL OR r.location_id = ANY($2))'];
    for (const [col, v] of [
      ['r.sku_id', filter.sku_id],
      ['r.owner_id', filter.owner_id],
      ['r.status', filter.status],
    ] as const)
      if (v) {
        params.push(v);
        where.push(`${col} = $${params.length}`);
      }
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total FROM wms.reservations r WHERE ${where.join(' AND ')}`,
      params,
    );
    const data = await this.dataSource.query(
      `SELECT r.id, r.location_id AS "locationId", l.code AS "locationCode", r.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              r.bin_id AS "binId", b.code AS "binCode", r.batch_id AS "batchId", bt.batch_no AS "batchNo",
              r.qty::float AS qty, r.picked_qty::float AS "pickedQty", r.owner_kind AS "ownerKind", r.owner_id AS "ownerId",
              r.status, r.expires_at AS "expiresAt", r.created_at AS "createdAt", r.released_at AS "releasedAt", r.release_reason AS "releaseReason"
         FROM wms.reservations r JOIN wms.skus s ON s.id = r.sku_id JOIN wms.locations l ON l.id = r.location_id
         LEFT JOIN wms.bins b ON b.id = r.bin_id LEFT JOIN wms.batches bt ON bt.id = r.batch_id
        WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
      params,
    );
    return { data, meta: { page: filter.page, page_size: filter.pageSize, total } };
  }

  /** Expiry job: releases reservations past expires_at (P3-BE-05). */
  async expireDue(limit = 200): Promise<number> {
    const due: { id: string; organisation_id: string }[] = await this.dataSource.query(
      `SELECT id, organisation_id FROM wms.reservations WHERE status = 'active' AND expires_at < now() ORDER BY expires_at LIMIT $1`,
      [limit],
    );
    for (const r of due) {
      const ctx = systemCtx(r.organisation_id);
      await this.release(ctx, r.id, 'expired', 'expired').catch((e) =>
        this.logger.warn(`expire ${r.id}: ${(e as Error).message}`),
      );
    }
    return due.length;
  }
}
