import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { NDR_REASON_LABELS, NdrReason } from '../tracking/status-maps/ndr-reasons';

/**
 * Shipping analytics in the shape of ClickPost's dashboard (delivery performance, courier
 * scorecard, zones, NDR reasons, pickup backlog) plus the §7.6 operations cards (order funnel,
 * exceptions). Range is by shipment creation date in IST; backlog and exception counts are
 * "right now" (not range-bound), as on ClickPost's control tower.
 */

export interface DashboardQuery {
  from?: string;
  to?: string;
  courierAccountId?: string;
  paymentMode?: string;
}

const pct = (num: number, den: number): number =>
  den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const days = (v: unknown): number =>
  v === null || v === undefined ? 0 : Math.round(Number(v) * 10) / 10;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function resolveRange(
  from?: string,
  to?: string,
  now = new Date(),
): { from: string; to: string } {
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const end = to ?? today;
  let start = from;
  if (!start) {
    const d = new Date(`${end}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 29);
    start = d.toISOString().slice(0, 10);
  }
  if (!DATE.test(start) || !DATE.test(end))
    throw new BadRequestException('from and to must be YYYY-MM-DD');
  if (start > end) throw new BadRequestException('from must be on or before to');
  const spanDays = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  if (spanDays > 366) throw new BadRequestException('The range can be at most one year.');
  return { from: start, to: end };
}

/** Per-group aggregate columns shared by the courier, zone, state and payment-mode tables. */
const GROUP_METRICS = `
  COUNT(*)::int AS shipments,
  COUNT(*) FILTER (WHERE s.picked_up_at IS NOT NULL)::int AS shipped,
  COUNT(*) FILTER (WHERE s.status = 'delivered')::int AS delivered,
  COUNT(*) FILTER (WHERE s.status LIKE 'rto%')::int AS rto,
  COUNT(*) FILTER (WHERE s.picked_up_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM shipment_tracking_events e WHERE e.shipment_id = s.id AND e.mapped_status = 'ndr'))::int AS ndr,
  COUNT(*) FILTER (WHERE s.status = 'delivered' AND s.attempts <= 1)::int AS first_attempt,
  COUNT(*) FILTER (WHERE s.status = 'delivered'
    AND COALESCE(s.promised_delivery_date, s.expected_delivery_date) IS NOT NULL)::int AS with_promise,
  COUNT(*) FILTER (WHERE s.status = 'delivered'
    AND (s.delivered_at AT TIME ZONE 'Asia/Kolkata')::date <= COALESCE(s.promised_delivery_date, s.expected_delivery_date))::int AS on_time,
  AVG(EXTRACT(EPOCH FROM (s.delivered_at - s.picked_up_at)) / 86400)
    FILTER (WHERE s.status = 'delivered' AND s.picked_up_at IS NOT NULL) AS avg_days,
  COUNT(*) FILTER (WHERE s.status IN ('picked_up','in_transit','out_for_delivery','ndr'))::int AS in_transit,
  COUNT(*) FILTER (WHERE s.is_stuck)::int AS stuck`;

interface GroupRaw {
  key: string | null;
  label?: string | null;
  shipments: number;
  shipped: number;
  delivered: number;
  rto: number;
  ndr: number;
  first_attempt: number;
  with_promise: number;
  on_time: number;
  avg_days: string | null;
  in_transit: number;
  stuck: number;
}

@Injectable()
export class ShippingDashboardService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async dashboard(organisationId: string, query: DashboardQuery) {
    const range = resolveRange(query.from, query.to);
    const params: unknown[] = [organisationId, range.from, range.to];
    const filters = [
      's.organisation_id = $1',
      `(s.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date`,
    ];
    if (query.courierAccountId) {
      params.push(query.courierAccountId);
      filters.push(`s.courier_account_id = $${params.length}::uuid`);
    }
    // Control tower counts forward shipments only; return pickups live on returns (design note 08).
    filters.push(`s.direction = 'forward'`);
    if (query.paymentMode === 'cod') filters.push(`s.payment_mode = 'cod'`);
    else if (query.paymentMode === 'prepaid') filters.push(`s.payment_mode <> 'cod'`);
    const where = filters.join(' AND ');
    // "Now" views ignore the date range but keep courier / payment filters.
    const nowWhere = ['s.organisation_id = $1', ...filters.slice(2)].join(' AND ');
    const q = <T>(sql: string, p: unknown[] = params) =>
      this.dataSource.query(sql, p) as Promise<T[]>;

    const [totalsRow] = await q<Record<string, unknown>>(`
      SELECT COUNT(*)::int AS shipments,
        COUNT(*) FILTER (WHERE s.status IN ('created','label_generated','manifested'))::int AS pickup_pending,
        COUNT(*) FILTER (WHERE s.status IN ('picked_up','in_transit'))::int AS in_transit,
        COUNT(*) FILTER (WHERE s.status = 'out_for_delivery')::int AS ofd,
        COUNT(*) FILTER (WHERE s.status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE s.status = 'ndr')::int AS ndr,
        COUNT(*) FILTER (WHERE s.status LIKE 'rto%')::int AS rto,
        COUNT(*) FILTER (WHERE s.status IN ('lost','damaged'))::int AS lost_damaged,
        COUNT(*) FILTER (WHERE s.status = 'cancelled')::int AS cancelled,
        COALESCE(SUM(s.cod_amount_paise) FILTER (WHERE s.payment_mode = 'cod' AND s.status <> 'cancelled'), 0)::bigint AS cod_paise,
        COUNT(*) FILTER (WHERE s.payment_mode <> 'cod')::int AS prepaid_count,
        COUNT(*) FILTER (WHERE s.payment_mode = 'cod')::int AS cod_count,
        COUNT(*) FILTER (WHERE s.picked_up_at IS NOT NULL AND s.label_generated_at IS NOT NULL)::int AS picked_with_label,
        COUNT(*) FILTER (WHERE s.picked_up_at IS NOT NULL AND s.label_generated_at IS NOT NULL
          AND s.picked_up_at <= s.label_generated_at + interval '24 hours')::int AS picked_in_sla
      FROM shipments s WHERE ${where}`);
    const [overall] = await q<GroupRaw>(
      `SELECT NULL AS key, ${GROUP_METRICS} FROM shipments s WHERE ${where}`,
    );

    const daily = await q<Record<string, unknown>>(
      `WITH days AS (SELECT generate_series($2::date, $3::date, interval '1 day')::date AS d),
       f AS (SELECT s.* FROM shipments s WHERE ${nowWhere})
       SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
         (SELECT COUNT(*) FROM f WHERE (f.created_at AT TIME ZONE 'Asia/Kolkata')::date = days.d)::int AS created,
         (SELECT COUNT(*) FROM f WHERE (f.picked_up_at AT TIME ZONE 'Asia/Kolkata')::date = days.d)::int AS picked_up,
         (SELECT COUNT(*) FROM f WHERE f.status = 'delivered' AND (f.delivered_at AT TIME ZONE 'Asia/Kolkata')::date = days.d)::int AS delivered,
         (SELECT COUNT(DISTINCT e.shipment_id) FROM shipment_tracking_events e JOIN f ON f.id = e.shipment_id
            WHERE e.mapped_status = 'ndr' AND (e.event_at AT TIME ZONE 'Asia/Kolkata')::date = days.d)::int AS ndr,
         (SELECT COUNT(*) FROM f WHERE (f.rto_initiated_at AT TIME ZONE 'Asia/Kolkata')::date = days.d)::int AS rto
       FROM days ORDER BY days.d`,
    );

    const group = (expr: string, label: string, join = '') =>
      q<GroupRaw>(`SELECT ${expr} AS key, ${label} AS label, ${GROUP_METRICS}
        FROM shipments s ${join} WHERE ${where} GROUP BY 1, 2 ORDER BY shipments DESC`);
    const [couriers, zones, states, modes] = await Promise.all([
      group(
        's.courier_account_id::text',
        'ca.label',
        'LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id',
      ),
      group(`COALESCE(s.zone, '—')`, 'NULL'),
      group(`COALESCE(s.destination_state, 'Unknown')`, 'NULL'),
      group(`CASE WHEN s.payment_mode = 'cod' THEN 'cod' ELSE 'prepaid' END`, 'NULL'),
    ]);

    const ndrReasons = await q<{ reason: string | null; count: number }>(`
      SELECT COALESCE(e.ndr_reason, 'other') AS reason, COUNT(*)::int AS count
      FROM shipment_tracking_events e JOIN shipments s ON s.id = e.shipment_id
      WHERE ${where} AND e.mapped_status = 'ndr'
      GROUP BY 1 ORDER BY count DESC`);

    // "Now" queries bind only the tenant and the optional filters (no dates).
    const nowParams = [params[0], ...params.slice(3)];
    const nowSql = nowWhere.replace(/\$(\d+)/g, (_, d: string) =>
      Number(d) >= 4 ? `$${Number(d) - 2}` : `$${d}`,
    );
    const [aging] = await q<Record<string, number>>(
      `SELECT
         COUNT(*) FILTER (WHERE age < interval '24 hours')::int AS b0,
         COUNT(*) FILTER (WHERE age >= interval '24 hours' AND age < interval '48 hours')::int AS b1,
         COUNT(*) FILTER (WHERE age >= interval '48 hours' AND age < interval '72 hours')::int AS b2,
         COUNT(*) FILTER (WHERE age >= interval '72 hours')::int AS b3
       FROM (SELECT now() - COALESCE(s.label_generated_at, s.created_at) AS age FROM shipments s
             WHERE ${nowSql} AND s.status IN ('created','label_generated','manifested')) x`,
      nowParams,
    );
    const [exc] = await this.dataSource.query(
      `SELECT
         (SELECT COUNT(*) FROM shipments s WHERE ${nowSql} AND s.is_stuck)::int AS stuck,
         (SELECT COUNT(*) FROM shipments s WHERE ${nowSql} AND s.is_delayed)::int AS delayed,
         (SELECT COUNT(*) FROM shipments s WHERE ${nowSql} AND s.label_error IS NOT NULL AND s.awb IS NULL AND s.status = 'created')::int AS label_failures,
         (SELECT COUNT(*) FROM pickups p WHERE p.organisation_id = $1 AND p.status = 'missed'
            AND p.pickup_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 7)::int AS pickups_missed,
         (SELECT COUNT(*) FROM manifests m WHERE m.organisation_id = $1 AND m.status = 'closed'
            AND m.closed_at < now() - interval '4 hours')::int AS overdue_manifests`,
      nowParams,
    );

    const [funnel] = await q<Record<string, number>>(
      `SELECT COUNT(*)::int AS received,
         COUNT(*) FILTER (WHERE o.status IN ('confirmed','allocated','packed','shipped','delivered','rto','returned','completed'))::int AS confirmed,
         COUNT(*) FILTER (WHERE o.status IN ('allocated','packed','shipped','delivered','rto','returned','completed'))::int AS allocated,
         COUNT(*) FILTER (WHERE o.status IN ('packed','shipped','delivered','rto','returned','completed'))::int AS packed,
         COUNT(*) FILTER (WHERE o.status IN ('shipped','delivered','rto','returned','completed'))::int AS shipped,
         COUNT(*) FILTER (WHERE o.status IN ('delivered','returned','completed'))::int AS delivered
       FROM orders o
       WHERE o.organisation_id = $1 AND (o.order_date AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date`,
      [organisationId, range.from, range.to],
    );

    const scored = (g: GroupRaw) => ({
      shipments: n(g.shipments),
      delivered: n(g.delivered),
      deliveredPct: pct(n(g.delivered), n(g.shipped)),
      rtoPct: pct(n(g.rto), n(g.shipped)),
      ndrPct: pct(n(g.ndr), n(g.shipped)),
      firstAttemptPct: pct(n(g.first_attempt), n(g.delivered)),
      onTimePct: pct(n(g.on_time), n(g.with_promise)),
      avgDeliveryDays: days(g.avg_days),
      inTransit: n(g.in_transit),
      stuck: n(g.stuck),
    });

    return {
      range,
      totals: {
        shipments: n(totalsRow.shipments),
        pickupPending: n(totalsRow.pickup_pending),
        inTransit: n(totalsRow.in_transit),
        outForDelivery: n(totalsRow.ofd),
        delivered: n(totalsRow.delivered),
        ndr: n(totalsRow.ndr),
        rto: n(totalsRow.rto),
        lostDamaged: n(totalsRow.lost_damaged),
        cancelled: n(totalsRow.cancelled),
        codPaise: n(totalsRow.cod_paise),
        prepaidCount: n(totalsRow.prepaid_count),
        codCount: n(totalsRow.cod_count),
      },
      rates: {
        deliveredPct: pct(n(overall.delivered), n(overall.shipped)),
        rtoPct: pct(n(overall.rto), n(overall.shipped)),
        ndrPct: pct(n(overall.ndr), n(overall.shipped)),
        firstAttemptDeliveryPct: pct(n(overall.first_attempt), n(overall.delivered)),
        onTimeDeliveryPct: pct(n(overall.on_time), n(overall.with_promise)),
        avgDeliveryDays: days(overall.avg_days),
        pickupSlaPct: pct(n(totalsRow.picked_in_sla), n(totalsRow.picked_with_label)),
      },
      daily: daily.map((d) => ({
        date: String(d.date),
        created: n(d.created),
        pickedUp: n(d.picked_up),
        delivered: n(d.delivered),
        ndr: n(d.ndr),
        rto: n(d.rto),
      })),
      byCourier: couriers.map((g) => {
        const s = scored(g);
        return {
          courierAccountId: g.key,
          courierLabel: g.label ?? 'Unknown courier',
          shipments: s.shipments,
          delivered: s.delivered,
          deliveredPct: s.deliveredPct,
          rtoPct: s.rtoPct,
          ndrPct: s.ndrPct,
          firstAttemptPct: s.firstAttemptPct,
          onTimePct: s.onTimePct,
          avgDeliveryDays: s.avgDeliveryDays,
          inTransit: s.inTransit,
          stuck: s.stuck,
        };
      }),
      byZone: zones.map((g) => {
        const s = scored(g);
        return {
          zone: g.key ?? '—',
          shipments: s.shipments,
          deliveredPct: s.deliveredPct,
          rtoPct: s.rtoPct,
          avgDeliveryDays: s.avgDeliveryDays,
        };
      }),
      byState: states.slice(0, 15).map((g) => {
        const s = scored(g);
        return {
          state: g.key ?? 'Unknown',
          shipments: s.shipments,
          deliveredPct: s.deliveredPct,
          rtoPct: s.rtoPct,
        };
      }),
      byPaymentMode: modes.map((g) => {
        const s = scored(g);
        return {
          paymentMode: g.key ?? 'prepaid',
          shipments: s.shipments,
          deliveredPct: s.deliveredPct,
          rtoPct: s.rtoPct,
        };
      }),
      ndrReasons: ndrReasons.map((r) => ({
        reason: NDR_REASON_LABELS[(r.reason ?? 'other') as NdrReason] ?? r.reason ?? 'Other',
        count: n(r.count),
      })),
      pickupAging: [
        { bucket: '0-24h', count: n(aging?.b0) },
        { bucket: '24-48h', count: n(aging?.b1) },
        { bucket: '48-72h', count: n(aging?.b2) },
        { bucket: '72h+', count: n(aging?.b3) },
      ],
      exceptions: {
        stuck: n(exc?.stuck),
        delayed: n(exc?.delayed),
        labelFailures: n(exc?.label_failures),
        pickupsMissed: n(exc?.pickups_missed),
        overdueManifests: n(exc?.overdue_manifests),
      },
      ordersFunnel: {
        received: n(funnel?.received),
        confirmed: n(funnel?.confirmed),
        allocated: n(funnel?.allocated),
        packed: n(funnel?.packed),
        shipped: n(funnel?.shipped),
        delivered: n(funnel?.delivered),
      },
    };
  }
}
