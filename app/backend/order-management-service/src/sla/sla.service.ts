import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  computeOrderSla,
  cutoffsForCourier,
  DEFAULT_CALENDAR,
  describePincode,
  isoWeekday,
  localDate,
  LocationCalendar,
  pickSlaDefinition,
  PincodeInfo,
  resolveZone,
  zonedTime,
  parseTime,
} from '@oms/oms-domain';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { clampLimit, fetchCursorPage, ListResult, SortField } from '../common/list';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { Order } from '../orders/entities/order.entity';
import { RateCardsService } from '../rate-cards/rate-cards.service';
import { OrderSettings } from '../settings/order-settings.defaults';
import { OrderSettingsService } from '../settings/order-settings.service';
import {
  ListBreachesQuery,
  ResolveBreachDto,
  SlaSummaryGroup,
  SlaSummaryQuery,
} from './dto/sla.dto';
import { LocationCutoff, SlaBreach, SlaDefinition } from './entities/sla.entities';
import { calendarView, toDateString } from './sla-config.service';

/** Statuses after confirmation: ship_by and the promise are known from here on. */
const CONFIRMED_STATUSES = new Set([
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
  'shipped',
  'delivered',
  'rto',
  'returned',
  'completed',
]);

/** Open orders the seed / recompute restamps. */
export const OPEN_ORDER_STATUSES = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
  'shipped',
] as const;

export interface SlaStamp {
  processBy: Date | null;
  shipBy: Date | null;
  promiseDate: string | null;
}

export interface SlaBreachView {
  id: string;
  orderId: string;
  orderNo: string | null;
  channel: string | null;
  locationId: string | null;
  locationName: string | null;
  shipmentId: string | null;
  shipmentNo: string | null;
  kind: string;
  dueAt: Date;
  breachedAt: Date;
  /** Minutes since the due time (until resolved, then up to the resolution). */
  ageMinutes: number;
  resolvedAt: Date | null;
  reasonCode: string | null;
  note: string | null;
  resolvedBy: string | null;
}

export interface SlaSummary {
  asOf: string;
  openBreaches: { total: number; byKind: Record<string, number> };
  atRisk: { windowHours: number; total: number; confirm: number; ship: number };
  /** Open orders by status and age since order time (0–4 h, 4–24 h, 1–3 d, 3 d+). */
  ageing: { buckets: string[]; byStatus: Record<string, Record<string, number>> };
  cutoffsToday: Array<{
    locationId: string;
    locationName: string;
    courierAccountId: string | null;
    courierName: string | null;
    cutoffAt: string;
    minutesLeft: number;
    passed: boolean;
    pendingOrders: number;
  }>;
  performance: {
    from: string;
    to: string;
    confirmed: RateCell;
    shipped: RateCell;
    delivered: RateCell;
    breachesByKind: Record<string, number>;
    /** Desk reason codes of resolved breaches (catalogue `sla_breach`). */
    breachesByReason: Record<string, number>;
    /** Breaches with no reason yet (open, or closed by the job). */
    unresolvedBreaches: number;
    groupBy?: SlaSummaryGroup;
    groups?: Array<{
      key: string | null;
      label: string;
      confirmed: RateCell;
      shipped: RateCell;
      delivered: RateCell;
      breaches: number;
    }>;
  };
}

interface PerfRow {
  key: string | null;
  label: string | null;
  c_total: number;
  c_ok: number;
  s_total: number;
  s_ok: number;
  d_total: number;
  d_ok: number;
  breaches: number;
}

/** Whitelisted SQL for `groupBy` (never user text). */
const GROUP_EXPRESSIONS: Record<SlaSummaryGroup, string> = {
  channel: 'channel',
  location: 'location_id::text',
  courier: 'courier_id::text',
};
const GROUP_LABELS: Record<SlaSummaryGroup | 'all', string> = {
  channel: 'channel',
  location: 'location_name',
  courier: 'courier_name',
  all: `'All orders'`,
};

/** §15 order pipeline and ageing: open statuses × age since order time. */
export const AGEING_STATUSES = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
] as const;
export const AGE_BUCKETS = ['0_4h', '4_24h', '1_3d', '3d_plus'] as const;
type AgeBucket = (typeof AGE_BUCKETS)[number];

interface RateCell {
  total: number;
  inSla: number;
  /** Percent with one decimal; null when nothing to measure. */
  pct: number | null;
}

/** Orders due within this many hours count as at risk (summary and orders list `slaAtRisk`). */
export const SLA_AT_RISK_HOURS = 2;
const AT_RISK_HOURS = SLA_AT_RISK_HOURS;
const DAY_MS = 86_400_000;

const BREACH_SORT: SortField<SlaBreach> = {
  expression: 'b.breached_at',
  type: 'timestamptz',
  value: (b) => new Date(b.breachedAt).toISOString(),
};

const rate = (total: number, inSla: number): RateCell => ({
  total,
  inSla,
  pct: total ? Math.round((inSla / total) * 1000) / 10 : null,
});

/**
 * SLA for orders (Build Spec 1 §10 SLA, §15 SLA performance): stamps process_by / ship_by /
 * promise_date, lists and resolves breaches, and serves the dashboard summary.
 */
@Injectable()
export class SlaService {
  private allocationsTable: boolean | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: OrderSettingsService,
    private readonly rateCards: RateCardsService,
    @InjectRepository(SlaBreach) private readonly breaches: Repository<SlaBreach>,
  ) {}

  /**
   * Computes and saves the order's SLA times inside the caller's transaction. Called on create
   * (process_by), on confirm and on allocate / assign-courier (ship_by and promise_date).
   * Does not bump the order version (a background stamp must not break an open edit).
   */
  async stampOrder(manager: EntityManager, orderId: string): Promise<SlaStamp | null> {
    const order = await manager.findOne(Order, { where: { id: orderId } });
    if (!order || order.status === 'cancelled') return null;
    const stamp = await this.computeFor(manager, order);
    await manager.query(
      `UPDATE orders SET process_by = $2, ship_by = $3, promise_date = $4 WHERE id = $1`,
      [order.id, stamp.processBy, stamp.shipBy, stamp.promiseDate],
    );
    return stamp;
  }

  /** The SLA times for an order, without saving them. */
  async computeFor(manager: EntityManager, order: Order): Promise<SlaStamp> {
    const organisationId = order.organisationId;
    const settings = await this.settings.get(organisationId);
    const location = await this.locationFor(manager, order);
    const calendar: LocationCalendar = location ? calendarView(location) : DEFAULT_CALENDAR;
    const definitions = await manager.find(SlaDefinition, { where: { organisationId } });
    const facts = { channel: order.channel, locationId: location?.id ?? null };
    const confirm = pickSlaDefinition(definitions, { ...facts, kind: 'confirm' });
    const ship = pickSlaDefinition(definitions, { ...facts, kind: 'ship' });

    const confirmedAt = CONFIRMED_STATUSES.has(order.status)
      ? await this.confirmedAt(manager, order)
      : null;
    const courier = confirmedAt ? await this.courierFor(manager, order) : null;
    const cutoffRows = location
      ? await manager.find(LocationCutoff, { where: { organisationId, locationId: location.id } })
      : [];
    const cutoffs = cutoffsForCourier(
      cutoffRows.map((c) => ({ ...c, days: c.days.map(Number) })),
      courier?.courierAccountId ?? null,
    );
    const tatDays = confirmedAt
      ? await this.tatDays(manager, organisationId, location, order, courier, settings)
      : null;

    const sla = computeOrderSla({
      orderDate: new Date(order.orderDate),
      confirmedAt,
      confirmHours: confirm?.hours ?? settings.sla.confirmWithinHours,
      confirmBusinessHoursOnly: confirm?.businessHoursOnly ?? true,
      shipHours: ship?.hours ?? settings.sla.shipWithinHours,
      shipBusinessHoursOnly: ship?.businessHoursOnly ?? true,
      calendar,
      cutoffs,
      tatDays,
      promiseBufferDays: settings.sla.promiseBufferDays,
    });
    return {
      processBy: sla.processBy,
      shipBy: sla.shipBy,
      promiseDate: sla.promisedDeliveryDate,
    };
  }

  /** The order's ship-from location, else the organisation's default pickup location. */
  private async locationFor(manager: EntityManager, order: Order): Promise<Location | null> {
    if (order.shipFromLocationId) {
      const found = await manager.findOne(Location, {
        where: { id: order.shipFromLocationId, organisationId: order.organisationId },
      });
      if (found) return found;
    }
    return manager.findOne(Location, {
      where: { organisationId: order.organisationId, isDefault: true },
    });
  }

  /** First confirmation time from the status history (a re-confirm after a hold keeps it). */
  private async confirmedAt(manager: EntityManager, order: Order): Promise<Date> {
    const rows = await manager.query<{ at: Date | null }[]>(
      `SELECT MIN(changed_at) AS at FROM order_status_history
       WHERE organisation_id = $1 AND order_id = $2 AND to_status = 'confirmed'`,
      [order.organisationId, order.id],
    );
    return rows[0]?.at ? new Date(rows[0].at) : new Date(order.orderDate);
  }

  /**
   * The courier the order will ship with: the active allocation's (allocation track, table may
   * not exist yet), else the latest live shipment's. Null when not chosen yet.
   */
  private async courierFor(
    manager: EntityManager,
    order: Order,
  ): Promise<{ courierAccountId: string; mode: string | null } | null> {
    if (this.allocationsTable === null) {
      const rows = await manager.query<{ t: string | null }[]>(
        `SELECT to_regclass('public.allocations')::text AS t`,
      );
      this.allocationsTable = !!rows[0]?.t;
    }
    if (this.allocationsTable) {
      const rows = await manager.query<{ courier: string; mode: string | null }[]>(
        `SELECT courier_account_id AS courier, mode FROM allocations
         WHERE organisation_id = $1 AND order_id = $2 AND status = 'active'
           AND courier_account_id IS NOT NULL
         ORDER BY decided_at DESC LIMIT 1`,
        [order.organisationId, order.id],
      );
      if (rows[0]) return { courierAccountId: rows[0].courier, mode: rows[0].mode };
    }
    const shipments = await manager.query<{ courier: string; mode: string | null }[]>(
      `SELECT courier_account_id AS courier, mode FROM shipments
       WHERE organisation_id = $1 AND order_id = $2 AND status <> 'cancelled'
       ORDER BY created_at DESC LIMIT 1`,
      [order.organisationId, order.id],
    );
    return shipments[0]
      ? { courierAccountId: shipments[0].courier, mode: shipments[0].mode }
      : null;
  }

  /**
   * Rate card TAT for the lane's zone (§10 "promised_delivery_date = ship_by plus rate card TAT
   * for the zone"): the chosen courier's fastest slab for the zone (and mode); without a courier,
   * the slowest active courier (a promise we can keep). Settings default when no card has one.
   */
  private async tatDays(
    manager: EntityManager,
    organisationId: string,
    location: Location | null,
    order: Order,
    courier: { courierAccountId: string; mode: string | null } | null,
    settings: OrderSettings,
  ): Promise<number> {
    const fallback = settings.sla.defaultTatDays;
    const toPincode = order.shippingAddress?.pincode;
    if (!location || !toPincode) return fallback;
    const accountIds = courier
      ? [courier.courierAccountId]
      : (
          await manager.query<{ id: string }[]>(
            `SELECT id FROM courier_accounts WHERE organisation_id = $1 AND status = 'active'`,
            [organisationId],
          )
        ).map((r) => r.id);
    if (!accountIds.length) return fallback;
    const cards = await this.rateCards.findEffective(organisationId, accountIds);
    if (!cards.size) return fallback;
    const [from, to] = await describePincodes(manager, [location.pincode, toPincode]);
    const tats: number[] = [];
    for (const effective of cards.values()) {
      const zone = resolveZone(
        from,
        to,
        effective.card.zoneScheme === 'custom' ? effective.rules : undefined,
      ).zone;
      const slabTats = effective.slabs
        .filter((s) => s.zone === zone && (!courier?.mode || s.mode === courier.mode))
        .map((s) => s.tatDays)
        .filter((t): t is number => typeof t === 'number' && t > 0);
      if (slabTats.length) tats.push(Math.min(...slabTats));
    }
    if (!tats.length) return fallback;
    return courier ? Math.min(...tats) : Math.max(...tats);
  }

  // ---- Breaches desk ----------------------------------------------------------------------

  async listBreaches(
    organisationId: string,
    query: ListBreachesQuery,
  ): Promise<ListResult<SlaBreachView>> {
    const status = query.status ?? 'open';
    const filtered = (withKind: boolean) => {
      const b = this.breaches
        .createQueryBuilder('b')
        .where('b.organisation_id = :organisationId', { organisationId });
      if (status === 'open') b.andWhere('b.resolved_at IS NULL');
      if (status === 'resolved') b.andWhere('b.resolved_at IS NOT NULL');
      if (withKind && query.kind) b.andWhere('b.kind = :kind', { kind: query.kind });
      if (query.channel || query.locationId) {
        b.innerJoin('orders', 'o', 'o.id = b.order_id AND o.organisation_id = b.organisation_id');
        if (query.channel) b.andWhere('o.channel = :channel', { channel: query.channel });
        if (query.locationId)
          b.andWhere('o.ship_from_location_id = :locationId', { locationId: query.locationId });
      }
      return b;
    };
    const [kindRows, total, page] = await Promise.all([
      filtered(false)
        .select('b.kind', 'key')
        .addSelect('COUNT(*)::int', 'count')
        .groupBy('b.kind')
        .getRawMany<{ key: string; count: number }>(),
      filtered(true).getCount(),
      fetchCursorPage(
        filtered(true),
        { key: 'breached_at', field: BREACH_SORT, direction: 'DESC' },
        { cursor: query.cursor, limit: clampLimit(query.limit), idColumn: 'b.id' },
      ),
    ]);
    return {
      items: await this.describeBreaches(organisationId, page.items),
      nextCursor: page.nextCursor,
      total,
      facets: { kind: Object.fromEntries(kindRows.map((r) => [r.key, Number(r.count)])) },
    };
  }

  private async describeBreaches(
    organisationId: string,
    rows: SlaBreach[],
  ): Promise<SlaBreachView[]> {
    if (!rows.length) return [];
    const orderIds = [...new Set(rows.map((r) => r.orderId))];
    const shipmentIds = [...new Set(rows.map((r) => r.shipmentId).filter((v): v is string => !!v))];
    const [orders, shipments] = await Promise.all([
      this.dataSource.query<
        {
          id: string;
          order_no: string;
          channel: string;
          location_id: string | null;
          location_name: string | null;
        }[]
      >(
        `SELECT o.id, o.order_no, o.channel, o.ship_from_location_id AS location_id, l.name AS location_name
         FROM orders o LEFT JOIN locations l ON l.id = o.ship_from_location_id
         WHERE o.organisation_id = $1 AND o.id = ANY($2)`,
        [organisationId, orderIds],
      ),
      shipmentIds.length
        ? this.dataSource.query<{ id: string; shipment_no: string }[]>(
            `SELECT id, shipment_no FROM shipments WHERE organisation_id = $1 AND id = ANY($2)`,
            [organisationId, shipmentIds],
          )
        : Promise.resolve([]),
    ]);
    const byOrder = new Map(orders.map((o) => [o.id, o]));
    const byShipment = new Map(shipments.map((s) => [s.id, s.shipment_no]));
    const now = Date.now();
    return rows.map((r) => {
      const o = byOrder.get(r.orderId);
      const end = r.resolvedAt ? new Date(r.resolvedAt).getTime() : now;
      return {
        id: r.id,
        orderId: r.orderId,
        orderNo: o?.order_no ?? null,
        channel: o?.channel ?? null,
        locationId: o?.location_id ?? null,
        locationName: o?.location_name ?? null,
        shipmentId: r.shipmentId,
        shipmentNo: r.shipmentId ? (byShipment.get(r.shipmentId) ?? null) : null,
        kind: r.kind,
        dueAt: r.dueAt,
        breachedAt: r.breachedAt,
        ageMinutes: Math.max(0, Math.round((end - new Date(r.dueAt).getTime()) / 60_000)),
        resolvedAt: r.resolvedAt,
        reasonCode: r.reasonCode,
        note: r.note,
        resolvedBy: r.resolvedBy,
      };
    });
  }

  /**
   * Desk resolution with a catalogue reason. Allowed on an open breach, and on one the job closed
   * by itself that has no reason yet (so "breaches by reason" stays complete); else 409.
   */
  async resolveBreach(
    organisationId: string,
    id: string,
    dto: ResolveBreachDto,
    actor: string | null,
  ): Promise<SlaBreachView> {
    const breach = await this.breaches.findOne({ where: { id, organisationId } });
    if (!breach) throw new NotFoundException(`SLA breach ${id} not found`);
    if (breach.resolvedAt && breach.reasonCode)
      throw new ConflictException('This breach is already resolved.');
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE sla_breaches SET resolved_at = COALESCE(resolved_at, now()), reason_code = $3,
           note = $4, resolved_by = COALESCE($5, resolved_by, 'user')
         WHERE id = $1 AND organisation_id = $2`,
        [id, organisationId, dto.reasonCode, dto.note || breach.note || null, actor],
      );
      await refreshBreachFlags(manager, organisationId, [breach.orderId]);
    });
    const saved = await this.breaches.findOneOrFail({ where: { id, organisationId } });
    return (await this.describeBreaches(organisationId, [saved]))[0];
  }

  // ---- Dashboard ----------------------------------------------------------------------------

  async summary(
    organisationId: string,
    query: SlaSummaryQuery,
    now = new Date(),
  ): Promise<SlaSummary> {
    const to = query.to ? new Date(query.to) : now;
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * DAY_MS);
    const soon = new Date(now.getTime() + AT_RISK_HOURS * 3_600_000);
    const q = <T>(sql: string, params: unknown[]) => this.dataSource.query<T>(sql, params);
    const groupExpr = query.groupBy ? GROUP_EXPRESSIONS[query.groupBy] : `'all'`;

    const [open, risk, perf, breachRows, ageing, cutoffsToday] = await Promise.all([
      q<{ kind: string; n: number }[]>(
        `SELECT kind, COUNT(*)::int AS n FROM sla_breaches
         WHERE organisation_id = $1 AND resolved_at IS NULL GROUP BY kind`,
        [organisationId],
      ),
      q<{ confirm: number; ship: number }[]>(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('received','pending_confirmation')
             AND process_by > $2 AND process_by <= $3)::int AS confirm,
           COUNT(*) FILTER (WHERE status IN ('confirmed','allocated','packed')
             AND ship_by > $2 AND ship_by <= $3)::int AS ship
         FROM orders WHERE organisation_id = $1 AND NOT sla_breached`,
        [organisationId, now, soon],
      ),
      q<PerfRow[]>(
        `WITH h AS (
           SELECT o.id, o.process_by, o.ship_by, o.promise_date, o.channel,
             o.ship_from_location_id AS location_id, l.name AS location_name,
             sc.courier_account_id AS courier_id, sc.courier_name,
             COALESCE(l.timezone, 'Asia/Kolkata') AS tz,
             MIN(x.changed_at) FILTER (WHERE x.to_status = 'confirmed') AS confirmed_at,
             MIN(x.changed_at) FILTER (WHERE x.to_status = 'shipped') AS shipped_at,
             MIN(x.changed_at) FILTER (WHERE x.to_status = 'delivered') AS delivered_at
           FROM orders o
           LEFT JOIN locations l ON l.id = o.ship_from_location_id
           LEFT JOIN LATERAL (
             SELECT s.courier_account_id, ca.label AS courier_name FROM shipments s
             JOIN courier_accounts ca ON ca.id = s.courier_account_id
             WHERE s.order_id = o.id AND s.status <> 'cancelled'
             ORDER BY s.created_at DESC LIMIT 1) sc ON true
           LEFT JOIN order_status_history x ON x.order_id = o.id AND x.organisation_id = o.organisation_id
           WHERE o.organisation_id = $1 AND o.order_date >= $2 AND o.order_date <= $3
           GROUP BY o.id, l.name, l.timezone, sc.courier_account_id, sc.courier_name)
         SELECT ${groupExpr} AS key, MIN(${GROUP_LABELS[query.groupBy ?? 'all']}) AS label,
           COUNT(*) FILTER (WHERE confirmed_at IS NOT NULL AND process_by IS NOT NULL)::int AS c_total,
           COUNT(*) FILTER (WHERE confirmed_at IS NOT NULL AND confirmed_at <= process_by)::int AS c_ok,
           COUNT(*) FILTER (WHERE shipped_at IS NOT NULL AND ship_by IS NOT NULL)::int AS s_total,
           COUNT(*) FILTER (WHERE shipped_at IS NOT NULL AND shipped_at <= ship_by)::int AS s_ok,
           COUNT(*) FILTER (WHERE delivered_at IS NOT NULL AND promise_date IS NOT NULL)::int AS d_total,
           COUNT(*) FILTER (WHERE delivered_at IS NOT NULL
             AND delivered_at < ((promise_date + 1)::timestamp AT TIME ZONE tz))::int AS d_ok,
           COALESCE(SUM((SELECT COUNT(*) FROM sla_breaches b
             WHERE b.order_id = h.id AND b.breached_at >= $2 AND b.breached_at <= $3)), 0)::int AS breaches
         FROM h GROUP BY 1 ORDER BY 1`,
        [organisationId, from, to],
      ),
      q<{ kind: string; reason: string | null; resolved: boolean; n: number }[]>(
        `SELECT kind, reason_code AS reason, (resolved_at IS NOT NULL) AS resolved,
           COUNT(*)::int AS n FROM sla_breaches
         WHERE organisation_id = $1 AND breached_at >= $2 AND breached_at <= $3
         GROUP BY kind, reason_code, (resolved_at IS NOT NULL)`,
        [organisationId, from, to],
      ),
      q<{ status: string; bucket: string; n: number }[]>(
        `SELECT status, CASE
             WHEN age < interval '4 hours' THEN '0_4h'
             WHEN age < interval '24 hours' THEN '4_24h'
             WHEN age < interval '3 days' THEN '1_3d'
             ELSE '3d_plus' END AS bucket,
           COUNT(*)::int AS n
         FROM (SELECT status, $2::timestamptz - order_date AS age FROM orders
               WHERE organisation_id = $1 AND status = ANY($3)) a
         GROUP BY 1, 2`,
        [organisationId, now, [...AGEING_STATUSES]],
      ),
      this.cutoffsToday(organisationId, now),
    ]);

    const byKind = Object.fromEntries(open.map((r) => [r.kind, Number(r.n)]));
    const breachesByKind: Record<string, number> = {};
    const breachesByReason: Record<string, number> = {};
    let unresolved = 0;
    for (const r of breachRows) {
      breachesByKind[r.kind] = (breachesByKind[r.kind] ?? 0) + Number(r.n);
      if (r.reason) breachesByReason[r.reason] = (breachesByReason[r.reason] ?? 0) + Number(r.n);
      else unresolved += Number(r.n);
    }
    const sum = (field: keyof PerfRow) => perf.reduce((a, r) => a + Number(r[field] ?? 0), 0);
    const ageingByStatus: Record<string, Record<AgeBucket, number>> = {};
    for (const status of AGEING_STATUSES)
      ageingByStatus[status] = { '0_4h': 0, '4_24h': 0, '1_3d': 0, '3d_plus': 0 };
    for (const r of ageing) ageingByStatus[r.status][r.bucket as AgeBucket] = Number(r.n);
    const confirmRisk = Number(risk[0]?.confirm ?? 0);
    const shipRisk = Number(risk[0]?.ship ?? 0);
    return {
      asOf: now.toISOString(),
      openBreaches: {
        total: Object.values(byKind).reduce((a, b) => a + b, 0),
        byKind,
      },
      atRisk: {
        windowHours: AT_RISK_HOURS,
        total: confirmRisk + shipRisk,
        confirm: confirmRisk,
        ship: shipRisk,
      },
      ageing: { buckets: [...AGE_BUCKETS], byStatus: ageingByStatus },
      cutoffsToday,
      performance: {
        from: from.toISOString(),
        to: to.toISOString(),
        confirmed: rate(sum('c_total'), sum('c_ok')),
        shipped: rate(sum('s_total'), sum('s_ok')),
        delivered: rate(sum('d_total'), sum('d_ok')),
        breachesByKind,
        breachesByReason,
        unresolvedBreaches: unresolved,
        ...(query.groupBy
          ? {
              groupBy: query.groupBy,
              groups: perf.map((r) => ({
                key: r.key,
                label: r.label ?? (query.groupBy === 'courier' ? 'Not shipped yet' : 'Not set'),
                confirmed: rate(Number(r.c_total), Number(r.c_ok)),
                shipped: rate(Number(r.s_total), Number(r.s_ok)),
                delivered: rate(Number(r.d_total), Number(r.d_ok)),
                breaches: Number(r.breaches),
              })),
            }
          : {}),
      },
    };
  }

  /**
   * Today's pickup cut-offs per location × courier (location timezone, holidays skipped) with
   * the open orders stamped to make that cut-off (ship_by equals it).
   */
  private async cutoffsToday(
    organisationId: string,
    now: Date,
  ): Promise<SlaSummary['cutoffsToday']> {
    const [locations, cutoffs] = await Promise.all([
      this.dataSource.getRepository(Location).find({ where: { organisationId, isActive: true } }),
      this.dataSource.getRepository(LocationCutoff).find({ where: { organisationId } }),
    ]);
    if (!cutoffs.length) return [];
    const accountIds = [
      ...new Set(cutoffs.map((c) => c.courierAccountId).filter((v): v is string => !!v)),
    ];
    const accounts = accountIds.length
      ? await this.dataSource.query<{ id: string; label: string }[]>(
          `SELECT id, label FROM courier_accounts WHERE organisation_id = $1 AND id = ANY($2)`,
          [organisationId, accountIds],
        )
      : [];
    const names = new Map(accounts.map((a) => [a.id, a.label]));
    const rows: SlaSummary['cutoffsToday'] = [];
    const defaultLocation = locations.find((l) => l.isDefault)?.id ?? null;
    for (const location of locations) {
      const today = localDate(now, location.timezone);
      const holidays = (location.holidays ?? []).map(toDateString);
      if (holidays.includes(today)) continue;
      const weekday = isoWeekday(today);
      for (const c of cutoffs.filter((x) => x.locationId === location.id)) {
        if (!c.days.map(Number).includes(weekday)) continue;
        const at = zonedTime(today, parseTime(c.cutoffTime), location.timezone);
        rows.push({
          locationId: location.id,
          locationName: location.name,
          courierAccountId: c.courierAccountId,
          courierName: c.courierAccountId ? (names.get(c.courierAccountId) ?? null) : null,
          cutoffAt: at.toISOString(),
          minutesLeft: Math.round((at.getTime() - now.getTime()) / 60_000),
          passed: at.getTime() <= now.getTime(),
          pendingOrders: 0,
        });
      }
    }
    if (rows.length) {
      const counts = await this.dataSource.query<
        { location_id: string; ship_by: Date; n: number }[]
      >(
        `SELECT ship_from_location_id AS location_id, ship_by, COUNT(*)::int AS n FROM orders
         WHERE organisation_id = $1 AND status IN ('confirmed','allocated','packed')
           AND ship_by = ANY($2::timestamptz[])
         GROUP BY ship_from_location_id, ship_by`,
        [organisationId, [...new Set(rows.map((r) => r.cutoffAt))]],
      );
      for (const row of rows)
        row.pendingOrders = counts
          .filter(
            (c) =>
              new Date(c.ship_by).toISOString() === row.cutoffAt &&
              (c.location_id ?? defaultLocation) === row.locationId,
          )
          .reduce((sum, c) => sum + Number(c.n), 0);
    }
    return rows.sort((a, b) => a.cutoffAt.localeCompare(b.cutoffAt));
  }
}

/** Pincode master facts for both ends; unknown pincodes fall back to prefix rules. */
export async function describePincodes(
  manager: EntityManager,
  pincodes: string[],
): Promise<PincodeInfo[]> {
  const rows = await manager.find(Pincode, { where: { pincode: In(pincodes) } });
  return pincodes.map((pincode) => {
    const row = rows.find((r) => r.pincode === pincode);
    return row
      ? { pincode, city: row.city, state: row.state, isMetro: row.isMetro }
      : describePincode(pincode, { pincode });
  });
}

/** Sets `orders.sla_breached` from open breaches (all orders of the org, or the given ones). */
export async function refreshBreachFlags(
  manager: EntityManager,
  organisationId: string | null,
  orderIds?: string[],
): Promise<void> {
  const scope: string[] = [];
  const params: unknown[] = [];
  if (organisationId) {
    params.push(organisationId);
    scope.push(`o.organisation_id = $${params.length}`);
  }
  if (orderIds) {
    params.push(orderIds);
    scope.push(`o.id = ANY($${params.length})`);
  }
  const where = scope.length ? `AND ${scope.join(' AND ')}` : '';
  await manager.query(
    `UPDATE orders o SET sla_breached = true WHERE NOT o.sla_breached ${where}
       AND EXISTS (SELECT 1 FROM sla_breaches b WHERE b.order_id = o.id AND b.resolved_at IS NULL)`,
    params,
  );
  await manager.query(
    `UPDATE orders o SET sla_breached = false WHERE o.sla_breached ${where}
       AND NOT EXISTS (SELECT 1 FROM sla_breaches b WHERE b.order_id = o.id AND b.resolved_at IS NULL)`,
    params,
  );
}
