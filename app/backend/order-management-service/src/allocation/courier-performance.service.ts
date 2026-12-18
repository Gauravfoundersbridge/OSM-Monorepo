import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

export type PerformanceGroupBy = 'courier' | 'lane' | 'mode';

export interface CourierPerformanceRow {
  courierAccountId: string;
  courierName: string;
  lane?: string;
  mode?: string;
  shipments: number;
  delivered: number;
  rto: number;
  deliveredRate: number;
  rtoRate: number;
  avgTatDays: number | null;
  onTimeRate: number | null;
  ndrRate: number | null;
  ndrToDeliveredRate: number | null;
  pickupAdherenceRate: number | null;
  weightDisputeRate: number | null;
  expectedFreightPerShipmentPaise: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ratio = (num: number, den: number) =>
  den > 0 ? Math.round((num / den) * 10000) / 10000 : null;

/**
 * Courier scorecard (Build Spec 1 §3 couriers, §10 lane performance, §15; addendum A9) from the
 * brand's own shipments created in the window. Rates over final outcomes (delivered / RTO / lost /
 * damaged); NDR % over all shipments; lane = origin city → destination pincode prefix (3 digits).
 */
@Injectable()
export class CourierPerformanceService {
  constructor(private readonly dataSource: DataSource) {}

  async report(
    organisationId: string,
    query: { from?: string; to?: string; groupBy?: PerformanceGroupBy },
  ): Promise<CourierPerformanceRow[]> {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * DAY_MS);
    if (from > to) throw new BadRequestException('"from" must be before "to".');
    const groupBy = query.groupBy ?? 'courier';
    const extra =
      groupBy === 'lane'
        ? `, COALESCE(l.address->>'city', l.code, '—') || ' → ' || left(s.destination_pincode, 3) || 'xxx'`
        : groupBy === 'mode'
          ? ', s.mode'
          : ", ''";

    const rows = await this.dataSource.query<
      {
        courier_account_id: string;
        courier_name: string;
        grp: string;
        shipments: number;
        delivered: number;
        rto: number;
        final: number;
        avg_tat_days: number | null;
        on_time: number;
        with_promise: number;
        ndr: number;
        ndr_delivered: number;
        picked_on_time: number;
        with_pickup_target: number;
        weight_disputes: number;
        avg_freight: number | null;
      }[]
    >(
      `WITH base AS (
         SELECT s.*, EXISTS (
                  SELECT 1 FROM shipment_status_history h
                   WHERE h.shipment_id = s.id AND h.to_status = 'ndr') AS had_ndr,
                ca.label AS courier_name ${extra} AS grp
           FROM shipments s
           JOIN courier_accounts ca ON ca.id = s.courier_account_id
           LEFT JOIN locations l ON l.id = s.ship_from_location_id
          WHERE s.organisation_id = $1 AND s.direction = 'forward'
            AND s.created_at BETWEEN $2 AND $3 AND s.status <> 'cancelled'
       )
       SELECT courier_account_id, courier_name, grp,
              count(*)::int AS shipments,
              count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
              count(*) FILTER (WHERE status LIKE 'rto_%')::int AS rto,
              count(*) FILTER (WHERE status IN ('delivered','rto_initiated','rto_in_transit','rto_delivered','lost','damaged'))::int AS final,
              avg(EXTRACT(EPOCH FROM (delivered_at - picked_up_at)) / 86400)
                FILTER (WHERE status = 'delivered' AND delivered_at IS NOT NULL AND picked_up_at IS NOT NULL)::float AS avg_tat_days,
              count(*) FILTER (WHERE status = 'delivered' AND promised_delivery_date IS NOT NULL
                               AND delivered_at::date <= promised_delivery_date)::int AS on_time,
              count(*) FILTER (WHERE status = 'delivered' AND promised_delivery_date IS NOT NULL)::int AS with_promise,
              count(*) FILTER (WHERE had_ndr)::int AS ndr,
              count(*) FILTER (WHERE had_ndr AND status = 'delivered')::int AS ndr_delivered,
              count(*) FILTER (WHERE picked_up_at IS NOT NULL AND expected_pickup_at IS NOT NULL
                               AND picked_up_at <= expected_pickup_at)::int AS picked_on_time,
              count(*) FILTER (WHERE picked_up_at IS NOT NULL AND expected_pickup_at IS NOT NULL)::int AS with_pickup_target,
              count(*) FILTER (WHERE weight_variance_flag)::int AS weight_disputes,
              avg(expected_freight_paise)::float AS avg_freight
         FROM base
        GROUP BY courier_account_id, courier_name, grp
        ORDER BY count(*) DESC, courier_name`,
      [organisationId, from, to],
    );

    return rows.map((r) => ({
      courierAccountId: r.courier_account_id,
      courierName: r.courier_name,
      ...(groupBy === 'lane' ? { lane: r.grp } : {}),
      ...(groupBy === 'mode' ? { mode: r.grp } : {}),
      shipments: r.shipments,
      delivered: r.delivered,
      rto: r.rto,
      deliveredRate: ratio(r.delivered, r.final) ?? 0,
      rtoRate: ratio(r.rto, r.final) ?? 0,
      avgTatDays: r.avg_tat_days === null ? null : Math.round(r.avg_tat_days * 10) / 10,
      onTimeRate: ratio(r.on_time, r.with_promise),
      ndrRate: ratio(r.ndr, r.shipments),
      ndrToDeliveredRate: ratio(r.ndr_delivered, r.ndr),
      pickupAdherenceRate: ratio(r.picked_on_time, r.with_pickup_target),
      weightDisputeRate: ratio(r.weight_disputes, r.shipments),
      expectedFreightPerShipmentPaise: r.avg_freight === null ? null : Math.round(r.avg_freight),
    }));
  }
}
