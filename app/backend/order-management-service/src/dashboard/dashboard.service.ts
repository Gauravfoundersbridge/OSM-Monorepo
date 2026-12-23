import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { iso, istToday } from '../reports/period';

/** A number on the dashboard and the filtered list it opens (§7.6 "every number links"). */
export interface LinkedCount {
  key: string;
  label: string;
  count: number;
  link: string;
}

export interface DashboardQuery {
  locationId?: string;
  channel?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TODAY_IST = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
const END_OF_TODAY = `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata')`;

const REACHED = {
  confirmed: [
    'confirmed',
    'allocated',
    'packed',
    'shipped',
    'delivered',
    'completed',
    'returned',
    'rto',
  ],
  allocated: ['allocated', 'packed', 'shipped', 'delivered', 'completed', 'returned', 'rto'],
  packed: ['packed', 'shipped', 'delivered', 'completed', 'returned', 'rto'],
  shipped: ['shipped', 'delivered', 'completed', 'returned', 'rto'],
};
const NDR_CLOSED = `('converted_to_rto', 'delivered_after_ndr', 'closed')`;
const NDR_BUCKETS = [
  { key: '0_24h', label: '0–24 h', sql: `now() - n.raised_at < interval '24 hours'` },
  {
    key: '24_48h',
    label: '24–48 h',
    sql: `now() - n.raised_at >= interval '24 hours' AND now() - n.raised_at < interval '48 hours'`,
  },
  {
    key: '48_72h',
    label: '48–72 h',
    sql: `now() - n.raised_at >= interval '48 hours' AND now() - n.raised_at < interval '72 hours'`,
  },
  { key: '72h_plus', label: '72 h+', sql: `now() - n.raised_at >= interval '72 hours'` },
];
const SLA_KIND_LABELS: Record<string, string> = {
  confirm: 'Confirmation',
  ship: 'Ship-by',
  pickup: 'Pickup',
  deliver: 'Delivery promise',
  ndr_response: 'NDR response',
};

const qs = (params: Record<string, string | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as [
    string,
    string,
  ][];
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
};

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const pick = (row: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null) return row[k];
  return null;
};

/**
 * Operations dashboard (Build Spec 1 §7.6, `/oms`): today's funnel, cut-offs with orders at
 * risk, SLA breaches, NDR by age, returns and refunds pending, channel sync health, courier
 * health, risk desk and top exceptions. Every number carries the web link to its filtered list.
 * The shipping control tower (`/shipping/dashboard`, P4) stays the shipment analytics view.
 */
@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async dashboard(organisationId: string, query: DashboardQuery = {}) {
    if (query.locationId && !UUID_RE.test(query.locationId))
      throw new BadRequestException('locationId must be a UUID.');
    if (query.channel && query.channel.length > 64)
      throw new BadRequestException('channel is too long.');

    const params: unknown[] = [organisationId];
    const bind = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const loc = query.locationId ? bind(query.locationId) : null;
    const chan = query.channel ? bind(query.channel) : null;
    /** Scope for anything joined to `orders o`. */
    const orderScope = [
      loc ? `o.ship_from_location_id = ${loc}::uuid` : null,
      chan ? `o.channel = ${chan}` : null,
    ]
      .filter(Boolean)
      .map((c) => ` AND ${c}`)
      .join('');
    const q = <T = Record<string, unknown>>(sql: string) =>
      this.dataSource.query(sql, params) as Promise<T[]>;
    const today = iso(istToday());
    const ordersLink = (extra: Record<string, string | undefined>) =>
      `/orders/all${qs({ channel: query.channel, ...extra })}`;

    const [funnelRow] = await q(`
      SELECT COUNT(*)::int AS received,
        ${Object.entries(REACHED)
          .map(
            ([k, s]) =>
              `COUNT(*) FILTER (WHERE o.status::text IN (${s.map((x) => `'${x}'`).join(', ')}))::int AS ${k}`,
          )
          .join(',\n        ')},
        COUNT(*) FILTER (WHERE o.status = 'on_hold')::int AS on_hold,
        COUNT(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelled
      FROM orders o
      WHERE o.organisation_id = $1 AND o.is_split_parent = false
        AND (o.order_date AT TIME ZONE 'Asia/Kolkata')::date = ${TODAY_IST}${orderScope}`);
    const todayLink = (tab?: string) => ordersLink({ from: today, to: today, tab });
    const funnel: LinkedCount[] = [
      {
        key: 'received',
        label: 'Received',
        count: funnelRow.received as number,
        link: todayLink(),
      },
      ...(['confirmed', 'allocated', 'packed', 'shipped'] as const).map((k) => ({
        key: k,
        label: k[0].toUpperCase() + k.slice(1),
        count: funnelRow[k] as number,
        link: todayLink(k),
      })),
    ];

    const cutoffs = await q(`
      SELECT lc.location_id, l.name AS location_name, lc.courier_account_id, ca.label AS courier_label,
             lc.cutoff_time, lc.days,
        (SELECT COUNT(*) FROM orders o
           LEFT JOIN LATERAL (SELECT a.courier_account_id FROM allocations a
                              WHERE a.order_id = o.id ORDER BY a.decided_at DESC LIMIT 1) a ON true
          WHERE o.organisation_id = $1 AND o.ship_from_location_id = lc.location_id
            AND (lc.courier_account_id IS NULL OR a.courier_account_id = lc.courier_account_id)
            AND o.status IN ('confirmed', 'allocated', 'packed')
            AND o.ship_by IS NOT NULL AND o.ship_by < ${END_OF_TODAY}${chan ? ` AND o.channel = ${chan}` : ''})::int AS at_risk
      FROM location_cutoffs lc
      JOIN locations l ON l.id = lc.location_id
      LEFT JOIN courier_accounts ca ON ca.id = lc.courier_account_id
      WHERE lc.organisation_id = $1${loc ? ` AND lc.location_id = ${loc}::uuid` : ''}
      ORDER BY l.name, ca.label NULLS LAST, lc.cutoff_time
      LIMIT 100`);

    const breaches = await q<{ kind: string; n: number }>(`
      SELECT b.kind, COUNT(*)::int AS n FROM sla_breaches b JOIN orders o ON o.id = b.order_id
      WHERE b.organisation_id = $1 AND b.resolved_at IS NULL${orderScope}
      GROUP BY b.kind ORDER BY n DESC`);

    const [ndrRow] = await q(`
      SELECT COUNT(*)::int AS open,
        ${NDR_BUCKETS.map((b) => `COUNT(*) FILTER (WHERE ${b.sql})::int AS "${b.key}"`).join(', ')}
      FROM ndr_cases n LEFT JOIN orders o ON o.id = n.order_id
      WHERE n.organisation_id = $1 AND n.status NOT IN ${NDR_CLOSED}
        ${loc ? `AND n.location_id = ${loc}::uuid` : ''}${chan ? ` AND o.channel = ${chan}` : ''}`);

    const [returnsRow] = await q(`
      SELECT COUNT(*) FILTER (WHERE r.status = 'requested')::int AS pending_approval,
             COUNT(*) FILTER (WHERE r.status IN ('approved', 'pickup_scheduled', 'picked_up', 'in_transit'))::int AS pending_receipt
      FROM returns r JOIN orders o ON o.id = r.order_id
      WHERE r.organisation_id = $1${orderScope}`);

    const [refundsRow] = await q(`
      SELECT COUNT(*) FILTER (WHERE f.status = 'pending_approval')::int AS pending_approval,
             COUNT(*) FILTER (WHERE f.status IN ('approved', 'processing'))::int AS processing,
             COUNT(*) FILTER (WHERE f.status = 'failed')::int AS failed,
             COALESCE(SUM(f.amount_paise) FILTER (WHERE f.status IN ('pending_approval', 'approved', 'processing', 'failed')), 0)::bigint AS pending_paise
      FROM refunds f LEFT JOIN orders o ON o.id = f.order_id
      WHERE f.organisation_id = $1${orderScope}`);

    const [riskRow] = await q(`
      SELECT COUNT(*) FILTER (WHERE o.status = 'pending_confirmation' AND o.confirmation_status = 'awaiting_customer')::int AS awaiting_customer,
             COUNT(*) FILTER (WHERE o.status = 'pending_confirmation' AND o.confirmation_status = 'desk_call')::int AS desk_call,
             COUNT(*) FILTER (WHERE o.status = 'on_hold' AND o.hold_reason_code IN ('risk_high', 'cod_limit'))::int AS held
      FROM orders o WHERE o.organisation_id = $1${orderScope}`);

    const exceptions = await q<{ kind: string; n: number }>(`
      SELECT e AS kind, COUNT(*)::int AS n
      FROM orders o CROSS JOIN LATERAL unnest(o.exceptions) e
      WHERE o.organisation_id = $1 AND o.status NOT IN ('cancelled', 'completed')${orderScope}
      GROUP BY e ORDER BY n DESC, e LIMIT 5`);

    const couriers = await q(`
      SELECT ca.id, ca.label, ca.provider, ca.health, ca.last_error, ca.last_error_at,
             ca.failures_today, ca.consecutive_failures,
        (SELECT COUNT(*) FROM shipments s WHERE s.courier_account_id = ca.id AND s.label_error IS NOT NULL
           AND (s.updated_at AT TIME ZONE 'Asia/Kolkata')::date = ${TODAY_IST}
           ${loc ? `AND s.ship_from_location_id = ${loc}::uuid` : ''})::int AS label_failures_today,
        (SELECT COUNT(*) FROM pickups p WHERE p.courier_account_id = ca.id AND p.status = 'missed'
           AND p.pickup_date >= ${TODAY_IST} - 7 ${loc ? `AND p.location_id = ${loc}::uuid` : ''})::int AS pickups_missed_7d
      FROM courier_accounts ca
      WHERE ca.organisation_id = $1 AND ca.status <> 'archived'
      ORDER BY CASE ca.health WHEN 'down' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END, ca.label
      LIMIT 50`);

    const channels = await this.channelHealth(organisationId, query, today);

    const sum = (rows: Record<string, unknown>[], k: string) =>
      rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

    return {
      generatedAt: new Date().toISOString(),
      date: today,
      filters: { locationId: query.locationId ?? null, channel: query.channel ?? null },
      funnel: {
        items: funnel,
        onHold: { count: funnelRow.on_hold as number, link: todayLink('on_hold') },
        cancelled: { count: funnelRow.cancelled as number, link: todayLink('cancelled') },
      },
      cutoffs: cutoffs.map((c) => ({
        locationId: c.location_id,
        locationName: c.location_name,
        courierAccountId: c.courier_account_id,
        courierLabel: c.courier_label ?? 'Any courier',
        cutoffTime: c.cutoff_time,
        days: c.days,
        ordersAtRisk: c.at_risk as number,
        link: ordersLink({ sla: 'risk' }),
      })),
      slaBreaches: {
        open: breaches.reduce((s, b) => s + b.n, 0),
        link: `/orders/sla${qs({ status: 'open' })}`,
        byKind: breaches.map((b) => ({
          key: b.kind,
          label: SLA_KIND_LABELS[b.kind] ?? b.kind,
          count: b.n,
          link: `/orders/sla${qs({ status: 'open', kind: b.kind })}`,
        })),
      },
      ndr: {
        open: ndrRow.open as number,
        link: '/orders/ndr',
        byAge: NDR_BUCKETS.map((b) => ({
          key: b.key,
          label: b.label,
          count: ndrRow[b.key] as number,
          link: `/orders/ndr${qs({ ageBucket: b.key })}`,
        })),
      },
      returns: {
        pendingApproval: {
          count: returnsRow.pending_approval as number,
          link: `/orders/returns${qs({ tab: 'requested' })}`,
        },
        pendingReceipt: {
          count: returnsRow.pending_receipt as number,
          link: `/orders/returns${qs({ tab: 'open' })}`,
        },
      },
      refunds: {
        pendingApproval: {
          count: refundsRow.pending_approval as number,
          link: `/orders/refunds${qs({ tab: 'pending_approval' })}`,
        },
        processing: {
          count: refundsRow.processing as number,
          link: `/orders/refunds${qs({ tab: 'processing' })}`,
        },
        failed: {
          count: refundsRow.failed as number,
          link: `/orders/refunds${qs({ tab: 'failed' })}`,
        },
        pendingPaise: Number(refundsRow.pending_paise ?? 0),
      },
      risk: {
        awaitingCustomer: {
          count: riskRow.awaiting_customer as number,
          link: ordersLink({ confirm: 'awaiting_customer' }),
        },
        deskCall: {
          count: riskRow.desk_call as number,
          link: ordersLink({ confirm: 'desk_call' }),
        },
        held: { count: riskRow.held as number, link: ordersLink({ tab: 'on_hold' }) },
      },
      couriers: {
        labelFailuresToday: {
          count: sum(couriers, 'label_failures_today'),
          link: `/orders/exceptions${qs({ exception: 'failed_label' })}`,
        },
        pickupsMissed7d: {
          count: sum(couriers, 'pickups_missed_7d'),
          link: `/orders/shipments/pickups${qs({ tab: 'missed' })}`,
        },
        accounts: couriers.map((c) => ({
          id: c.id,
          label: c.label,
          provider: c.provider,
          health: c.health,
          lastError: c.last_error,
          lastErrorAt: c.last_error_at,
          labelFailuresToday: c.label_failures_today as number,
          pickupsMissed7d: c.pickups_missed_7d as number,
          link: '/orders/couriers',
        })),
      },
      channels,
      topExceptions: exceptions.map((e) => ({
        key: e.kind,
        label: e.kind.replace(/_/g, ' '),
        count: e.n,
        link: `/orders/exceptions${qs({ exception: e.kind })}`,
      })),
    };
  }

  /**
   * Channel sync health. `channel_connections` / `channel_sync_runs` arrive with the channels
   * area (P10-02); until they exist the card lists orders today per channel only.
   */
  private async channelHealth(organisationId: string, query: DashboardQuery, today: string) {
    const params: unknown[] = [organisationId];
    if (query.channel) params.push(query.channel);
    const byChannel = (await this.dataSource.query(
      `SELECT o.channel, COUNT(*)::int AS orders_today,
              COUNT(*) FILTER (WHERE 'unmapped_sku' = ANY(o.exceptions))::int AS unmapped,
              COUNT(*) FILTER (WHERE 'sync_error' = ANY(o.exceptions))::int AS sync_errors
       FROM orders o
       WHERE o.organisation_id = $1 AND (o.order_date AT TIME ZONE 'Asia/Kolkata')::date = ${TODAY_IST}
         ${query.channel ? 'AND o.channel = $2' : ''}
       GROUP BY o.channel ORDER BY orders_today DESC`,
      params,
    )) as { channel: string; orders_today: number; unmapped: number; sync_errors: number }[];
    const ordersToday = byChannel.map((c) => ({
      key: c.channel,
      label: c.channel,
      count: c.orders_today,
      unmapped: c.unmapped,
      syncErrors: c.sync_errors,
      link: `/orders/all${qs({ channel: c.channel, from: today, to: today })}`,
    }));

    const [reg] = (await this.dataSource.query(
      `SELECT to_regclass('channel_connections') IS NOT NULL AS connections,
              to_regclass('channel_sync_runs') IS NOT NULL AS runs`,
    )) as { connections: boolean; runs: boolean }[];
    if (!reg?.connections) return { available: false, connections: [], ordersToday };

    let connections: Record<string, unknown>[] = [];
    try {
      const rows = (await this.dataSource.query(
        `SELECT jsonb_build_object('id', c.id, 'provider', c.provider, 'name', c.name, 'status', c.status,
                  'health', c.health, 'last_order_sync_at', c.last_order_sync_at, 'last_error', c.last_error,
                  'last_inventory_push_at', c.last_inventory_push_at,
                  'push_errors', (SELECT count(*)::int FROM channel_listings l
                                   WHERE l.connection_id = c.id AND l.last_error IS NOT NULL)) AS row
           FROM channel_connections c
          WHERE c.organisation_id = $1 AND c.status <> 'disconnected' ORDER BY c.name LIMIT 100`,
        [organisationId],
      )) as { row: unknown }[];
      connections = rows.map((r) => asObj(r.row));
    } catch (error) {
      this.logger.warn(`channel_connections not readable: ${(error as Error).message}`);
      return { available: false, connections: [], ordersToday };
    }
    const failures = new Map<string, number>();
    if (reg.runs) {
      try {
        const rows = (await this.dataSource.query(
          `SELECT jsonb_build_object('connection_id', r.connection_id, 'failed', r.failed) AS row
             FROM channel_sync_runs r
            WHERE r.organisation_id = $1 AND r.started_at > now() - interval '24 hours' AND r.failed > 0`,
          [organisationId],
        )) as { row: unknown }[];
        for (const { row } of rows) {
          const r = asObj(row);
          const id = String(pick(r, 'connection_id', 'channel_connection_id') ?? '');
          if (id) failures.set(id, (failures.get(id) ?? 0) + Number(r.failed ?? 1));
        }
      } catch (error) {
        this.logger.warn(`channel_sync_runs not readable: ${(error as Error).message}`);
      }
    }
    const provider = (c: Record<string, unknown>) =>
      String(pick(c, 'provider', 'channel', 'kind') ?? '');
    return {
      available: true,
      connections: connections
        .filter(
          (c) =>
            !query.channel || provider(c) === query.channel || pick(c, 'channel') === query.channel,
        )
        .map((c) => {
          const id = String(c.id);
          return {
            id,
            provider: provider(c),
            name: pick(c, 'name', 'store_name', 'label', 'seller_name'),
            status: pick(c, 'status'),
            health: pick(c, 'health'),
            lastSyncAt: pick(c, 'last_order_sync_at', 'last_sync_at', 'last_synced_at'),
            lastError: pick(c, 'last_error'),
            failures24h: failures.get(id) ?? 0,
            pushErrors: Number(pick(c, 'push_errors') ?? 0),
            lastInventoryPushAt: pick(c, 'last_inventory_push_at'),
            link: '/orders/channels',
          };
        }),
      ordersToday,
    };
  }
}
