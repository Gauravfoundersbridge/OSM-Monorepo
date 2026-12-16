import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { decodeCursor, encodeCursor, ListResult } from '../common/list';

/**
 * Read model for shipment rows on the tracking board (same shape as the shipments list,
 * `ShipmentListItem` in docs/order-management/05-phase-3-4-shipping-tracking.md). Raw SQL so the
 * board can join order, courier account, location and manifest in one query.
 */
export interface ShipmentRow {
  id: string;
  shipmentNo: string;
  awb: string | null;
  orderId: string;
  orderNo: string;
  channel: string;
  courierAccountId: string;
  courierCode: string;
  courierLabel: string;
  subCourier: string | null;
  mode: string;
  shipFromLocationId: string;
  shipFromName: string | null;
  destinationCity: string | null;
  destinationState: string | null;
  destinationPincode: string;
  packageCount: number;
  declaredWeightG: number;
  packedWeightG: number | null;
  chargeableWeightG: number;
  paymentMode: string;
  codAmountPaise: number;
  status: string;
  lastEventStatus: string | null;
  lastEventLocation: string | null;
  lastEventAt: string | null;
  statusChangedAt: string;
  promisedDeliveryDate: string | null;
  expectedDeliveryDate: string | null;
  attempts: number;
  manifestId: string | null;
  manifestNo: string | null;
  expectedTotalPaise: number;
  isDelayed: boolean;
  isStuck: boolean;
  weightVarianceFlag: boolean;
  createdAt: string;
  pickedUpAt: string | null;
  deliveredAt: string | null;
}

export const SHIPMENT_ROW_SELECT = `
  s.id AS "id", s.shipment_no AS "shipmentNo", s.awb AS "awb", s.order_id AS "orderId",
  o.order_no AS "orderNo", o.channel AS "channel", s.courier_account_id AS "courierAccountId",
  s.courier_code AS "courierCode", ca.label AS "courierLabel", s.sub_courier AS "subCourier",
  s.mode AS "mode", s.ship_from_location_id AS "shipFromLocationId", l.name AS "shipFromName",
  s.destination_city AS "destinationCity", s.destination_state AS "destinationState",
  s.destination_pincode AS "destinationPincode",
  (SELECT COUNT(*)::int FROM shipment_packages p WHERE p.shipment_id = s.id) AS "packageCount",
  s.declared_weight_g AS "declaredWeightG", s.packed_weight_g AS "packedWeightG",
  s.chargeable_weight_g AS "chargeableWeightG", s.payment_mode AS "paymentMode",
  s.cod_amount_paise::bigint AS "codAmountPaise", s.status AS "status",
  s.last_event_status AS "lastEventStatus", s.last_event_location AS "lastEventLocation",
  s.last_event_at AS "lastEventAt", s.status_changed_at AS "statusChangedAt",
  to_char(s.promised_delivery_date, 'YYYY-MM-DD') AS "promisedDeliveryDate",
  to_char(s.expected_delivery_date, 'YYYY-MM-DD') AS "expectedDeliveryDate",
  s.attempts AS "attempts", s.manifest_id AS "manifestId", m.manifest_no AS "manifestNo",
  (s.expected_freight_paise + s.expected_cod_fee_paise + s.expected_fuel_paise + s.expected_gst_paise)::bigint AS "expectedTotalPaise",
  s.is_delayed AS "isDelayed", s.is_stuck AS "isStuck", s.weight_variance_flag AS "weightVarianceFlag",
  s.created_at AS "createdAt", s.picked_up_at AS "pickedUpAt", s.delivered_at AS "deliveredAt"`;

export const SHIPMENT_ROW_FROM = `
  FROM shipments s
  JOIN orders o ON o.id = s.order_id
  LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id
  LEFT JOIN locations l ON l.id = s.ship_from_location_id
  LEFT JOIN manifests m ON m.id = s.manifest_id`;

type RawRow = Omit<ShipmentRow, 'codAmountPaise' | 'expectedTotalPaise'> & {
  codAmountPaise: string | number;
  expectedTotalPaise: string | number;
  lastEventAt: Date | string | null;
  statusChangedAt: Date | string;
  createdAt: Date | string;
  pickedUpAt: Date | string | null;
  deliveredAt: Date | string | null;
};

const iso = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString();

export function toShipmentRow(raw: RawRow): ShipmentRow {
  return {
    ...raw,
    codAmountPaise: Number(raw.codAmountPaise),
    expectedTotalPaise: Number(raw.expectedTotalPaise),
    packageCount: Number(raw.packageCount),
    lastEventAt: iso(raw.lastEventAt),
    statusChangedAt: iso(raw.statusChangedAt)!,
    createdAt: iso(raw.createdAt)!,
    pickedUpAt: iso(raw.pickedUpAt),
    deliveredAt: iso(raw.deliveredAt),
  };
}

/**
 * Keyset page over shipments sorted by the latest activity (last scan, else status change), newest
 * first. `where` is SQL with `$n` parameters already in `params`.
 */
export async function pageShipmentRows(
  dataSource: DataSource,
  where: string,
  params: unknown[],
  options: { cursor?: string; limit: number },
): Promise<Pick<ListResult<ShipmentRow>, 'items' | 'nextCursor'>> {
  const sortExpr = 'COALESCE(s.last_event_at, s.status_changed_at)';
  const args = [...params];
  let cursorSql = '';
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    if (c.k !== 'activity')
      throw new BadRequestException('The page cursor is not valid; reload the list.');
    args.push(c.v, c.id);
    cursorSql = ` AND (${sortExpr}, s.id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`;
  }
  args.push(options.limit + 1);
  const rows = (await dataSource.query(
    `SELECT ${SHIPMENT_ROW_SELECT}, ${sortExpr} AS "_sort" ${SHIPMENT_ROW_FROM}
     WHERE ${where}${cursorSql}
     ORDER BY ${sortExpr} DESC, s.id DESC LIMIT $${args.length}`,
    args,
  )) as (RawRow & { _sort: Date })[];
  const items = rows.slice(0, options.limit);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > options.limit && last
      ? encodeCursor({ k: 'activity', v: new Date(last._sort).toISOString(), id: last.id })
      : null;
  return {
    items: items.map((r) => {
      const row: Partial<typeof r> = { ...r };
      delete row._sort;
      return toShipmentRow(row as RawRow);
    }),
    nextCursor,
  };
}
