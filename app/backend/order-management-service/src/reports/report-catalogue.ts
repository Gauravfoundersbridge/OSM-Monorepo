/**
 * OMS report catalogue (Build Spec 1 §15). Every report is one parameterised SQL query built by
 * `buildReportQuery`. Group-bys, filters and measures are whitelisted here: request values only
 * pick an entry by key or travel as bind parameters, never as SQL. `$1` is always the
 * organisation id; dated reports bind the period as `$2` / `$3` (IST calendar dates).
 *
 * A report has one or more grains. The first grain is the default; a group-by that only exists
 * on a later grain (e.g. SKU on order summary) switches to that grain. Registers also offer the
 * `rows` group-by, which returns detail rows instead of aggregates.
 */

export type ValueType =
  'count' | 'paise' | 'percent' | 'number' | 'hours' | 'days' | 'text' | 'date';

export interface Measure {
  key: string;
  label: string;
  type: ValueType;
  sql: string;
}

export interface GroupBy {
  key: string;
  label: string;
  sql: string;
}

export interface Filter {
  key: string;
  label: string;
  /** SQL with one `?` for the bound value. */
  sql: string;
  type: 'text' | 'uuid' | 'enum';
  values?: readonly string[];
}

export interface Grain {
  from: string;
  /** Tenant column of the grain's root table. */
  org: string;
  where?: string[];
  groupBys: GroupBy[];
  measures: Measure[];
  /** Register rows for `groupBy=rows`. */
  detail?: Measure[];
  detailOrder?: string;
}

export interface ReportDef {
  code: string;
  title: string;
  description: string;
  /** SQL date expression for the period; null for snapshot reports (open items now). */
  dateExpr: string | null;
  defaultGroupBy: string;
  filters: Filter[];
  grains: Grain[];
}

export const REPORT_PREFIX = 'reports.oms.';
export const ROWS = 'rows';

const ist = (col: string) => `(${col} AT TIME ZONE 'Asia/Kolkata')::date`;
const pct = (num: string, den: string) =>
  `ROUND(100.0 * (${num})::numeric / NULLIF((${den}), 0), 1)`;
const hoursAvg = (expr: string, filter?: string) =>
  `ROUND((AVG(EXTRACT(EPOCH FROM ${expr}) / 3600)${filter ? ` FILTER (WHERE ${filter})` : ''})::numeric, 1)`;
const daysAvg = (expr: string, filter?: string) =>
  `ROUND((AVG(EXTRACT(EPOCH FROM ${expr}) / 86400)${filter ? ` FILTER (WHERE ${filter})` : ''})::numeric, 1)`;
const sum = (expr: string) => `COALESCE(SUM(${expr}), 0)::bigint`;
const count = (filter?: string) => `COUNT(*)${filter ? ` FILTER (WHERE ${filter})` : ''}::int`;

const timeGroups = (dateExpr: string): GroupBy[] => [
  { key: 'day', label: 'Day', sql: `to_char(${dateExpr}, 'YYYY-MM-DD')` },
  {
    key: 'week',
    label: 'Week (from Monday)',
    sql: `to_char(date_trunc('week', ${dateExpr}), 'YYYY-MM-DD')`,
  },
  { key: 'month', label: 'Month', sql: `to_char(${dateExpr}, 'YYYY-MM')` },
];

const m = (key: string, label: string, type: ValueType, sql: string): Measure => ({
  key,
  label,
  type,
  sql,
});
const g = (key: string, label: string, sql: string): GroupBy => ({ key, label, sql });
const f = (
  key: string,
  label: string,
  sql: string,
  type: Filter['type'] = 'text',
  values?: readonly string[],
): Filter => ({ key, label, sql, type, values });

// ---- shared fragments --------------------------------------------------------------------

const ORDER_DATE = ist('o.order_date');
const SHIP_DATE = ist('s.created_at');
const courierLabel = `COALESCE(ca.label, s.courier_code, '(none)')`;
const lane = `COALESCE(left(l.pincode, 3), '???') || ' → ' || COALESCE(left(s.destination_pincode, 3), '???')`;
const PICKED = `s.picked_up_at IS NOT NULL`;
const DELIVERED = `s.status = 'delivered'`;
const RTO = `(s.status LIKE 'rto%' OR s.rto_initiated_at IS NOT NULL)`;
const OPEN_ORDER = `o.status IN ('received', 'pending_confirmation', 'confirmed', 'on_hold', 'allocated', 'packed')`;

const orderFilters = [
  f('channel', 'Channel', 'o.channel = ?'),
  f('locationId', 'Location', 'o.ship_from_location_id = ?::uuid', 'uuid'),
];
const shipmentFilters = [
  f('courierAccountId', 'Courier', 's.courier_account_id = ?::uuid', 'uuid'),
  f('locationId', 'Location', 's.ship_from_location_id = ?::uuid', 'uuid'),
  f('state', 'Destination state', 's.destination_state = ?'),
  f('mode', 'Mode', 's.mode = ?'),
  f('zone', 'Zone', 's.zone = ?'),
  f('paymentMode', 'Payment mode', 's.payment_mode = ?', 'enum', ['cod', 'prepaid']),
];

const SHIPMENTS_FROM = `shipments s
  LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id
  LEFT JOIN locations l ON l.id = s.ship_from_location_id`;

const deliveryMeasures = [
  m('delivered_pct', 'Delivered %', 'percent', pct(count(DELIVERED), count(PICKED))),
  m(
    'avg_tat_days',
    'Avg TAT pickup → delivery (days)',
    'days',
    daysAvg('s.delivered_at - s.picked_up_at', `${DELIVERED} AND s.picked_up_at IS NOT NULL`),
  ),
];

// ---- reports -------------------------------------------------------------------------------

const orderSummary: ReportDef = {
  code: 'order_summary',
  title: 'Order summary',
  description:
    'Orders, units, gross and net value, discounts, COD share, average order value and cancellation rate. By SKU or category the values are line totals (order-level shipping and charges excluded).',
  dateExpr: ORDER_DATE,
  defaultGroupBy: 'channel',
  filters: [
    ...orderFilters,
    f('state', 'Shipping state', `o.shipping_address->>'state' = ?`),
    f('paymentMode', 'Payment mode', 'o.payment_mode::text = ?', 'enum', ['cod', 'prepaid']),
    f(
      'sku',
      'SKU',
      'EXISTS (SELECT 1 FROM order_lines fl WHERE fl.order_id = o.id AND fl.sku = ?)',
    ),
  ],
  grains: [
    {
      from: `orders o LEFT JOIN locations l ON l.id = o.ship_from_location_id`,
      org: 'o.organisation_id',
      where: ['o.is_split_parent = false'],
      groupBys: [
        g('channel', 'Channel', 'o.channel'),
        g('entity', 'Entity (GSTIN)', `COALESCE(l.gstin, '(none)')`),
        g('location', 'Location', `COALESCE(l.name, '(none)')`),
        g('state', 'Shipping state', `COALESCE(o.shipping_address->>'state', '(none)')`),
        g('payment_mode', 'Payment mode', 'o.payment_mode::text'),
        ...timeGroups(ORDER_DATE),
      ],
      measures: [
        m('orders', 'Orders', 'count', count()),
        m(
          'units',
          'Units',
          'count',
          `COALESCE(SUM((SELECT SUM(x.qty_ordered) FROM order_lines x WHERE x.order_id = o.id)), 0)::int`,
        ),
        m('gross_paise', 'Gross value', 'paise', sum('o.subtotal_paise')),
        m('discount_paise', 'Discounts', 'paise', sum('o.discount_paise')),
        m('net_paise', 'Net value', 'paise', sum('o.total_paise')),
        m('cod_share_pct', 'COD share %', 'percent', pct(count(`o.payment_mode = 'cod'`), count())),
        m(
          'aov_paise',
          'Average order value',
          'paise',
          `ROUND(SUM(o.total_paise)::numeric / NULLIF(COUNT(*), 0))::bigint`,
        ),
        m(
          'cancellation_pct',
          'Cancellation rate %',
          'percent',
          pct(count(`o.status = 'cancelled'`), count()),
        ),
      ],
    },
    {
      from: `order_lines ol JOIN orders o ON o.id = ol.order_id
        LEFT JOIN skus k ON k.organisation_id = o.organisation_id AND k.code = ol.sku
        LEFT JOIN locations l ON l.id = o.ship_from_location_id`,
      org: 'o.organisation_id',
      where: ['o.is_split_parent = false'],
      groupBys: [
        g('sku', 'SKU', 'ol.sku'),
        g('category', 'Category', `COALESCE(k.category, '(none)')`),
      ],
      measures: [
        m('orders', 'Orders', 'count', 'COUNT(DISTINCT o.id)::int'),
        m('units', 'Units', 'count', 'COALESCE(SUM(ol.qty_ordered), 0)::int'),
        m('gross_paise', 'Gross value', 'paise', sum('ol.qty_ordered * ol.unit_price_paise')),
        m('discount_paise', 'Discounts', 'paise', sum('ol.discount_paise')),
        m('net_paise', 'Net value', 'paise', sum('ol.line_total_paise')),
        m(
          'cod_share_pct',
          'COD share %',
          'percent',
          pct(`COUNT(DISTINCT o.id) FILTER (WHERE o.payment_mode = 'cod')`, 'COUNT(DISTINCT o.id)'),
        ),
        m(
          'aov_paise',
          'Average order value',
          'paise',
          `ROUND(SUM(ol.line_total_paise)::numeric / NULLIF(COUNT(DISTINCT o.id), 0))::bigint`,
        ),
        m(
          'cancellation_pct',
          'Cancellation rate %',
          'percent',
          pct(`COUNT(DISTINCT o.id) FILTER (WHERE o.status = 'cancelled')`, 'COUNT(DISTINCT o.id)'),
        ),
      ],
    },
  ],
};

const ageing = (from: string, to: string | null) =>
  count(
    `now() - o.order_date >= interval '${from}'${to ? ` AND now() - o.order_date < interval '${to}'` : ''}`,
  );

const orderPipeline: ReportDef = {
  code: 'order_pipeline',
  title: 'Order pipeline and ageing',
  description:
    'Open orders now, by status and age bucket (0–4 h, 4–24 h, 1–3 d, 3 d+). Ignores the period.',
  dateExpr: null,
  defaultGroupBy: 'status',
  filters: orderFilters,
  grains: [
    {
      from: `orders o LEFT JOIN locations l ON l.id = o.ship_from_location_id`,
      org: 'o.organisation_id',
      where: [OPEN_ORDER, 'o.is_split_parent = false'],
      groupBys: [
        g('status', 'Status', 'o.status::text'),
        g('channel', 'Channel', 'o.channel'),
        g('location', 'Location', `COALESCE(l.name, '(none)')`),
      ],
      measures: [
        m('orders', 'Open orders', 'count', count()),
        m('age_0_4h', '0–4 h', 'count', ageing('0 hours', '4 hours')),
        m('age_4_24h', '4–24 h', 'count', ageing('4 hours', '24 hours')),
        m('age_1_3d', '1–3 d', 'count', ageing('24 hours', '72 hours')),
        m('age_3d_plus', '3 d+', 'count', ageing('72 hours', null)),
        m(
          'oldest_hours',
          'Oldest (hours)',
          'hours',
          `ROUND((EXTRACT(EPOCH FROM MAX(now() - o.order_date)) / 3600)::numeric, 1)`,
        ),
      ],
    },
  ],
};

const slaPerformance: ReportDef = {
  code: 'sla_performance',
  title: 'SLA performance',
  description:
    'Orders confirmed within the processing SLA, shipped (picked up) by ship-by, delivered by the promise date, and breaches. Group by breach reason or kind for the breach breakdown.',
  dateExpr: ORDER_DATE,
  defaultGroupBy: 'channel',
  filters: [
    ...orderFilters,
    f(
      'courierAccountId',
      'Courier',
      'EXISTS (SELECT 1 FROM shipments fs WHERE fs.order_id = o.id AND fs.courier_account_id = ?::uuid)',
      'uuid',
    ),
  ],
  grains: [
    {
      from: `orders o
        LEFT JOIN locations l ON l.id = o.ship_from_location_id
        LEFT JOIN LATERAL (
          SELECT s1.picked_up_at, s1.delivered_at, s1.courier_account_id, s1.courier_code
          FROM shipments s1 WHERE s1.order_id = o.id AND s1.direction = 'forward' AND s1.status <> 'cancelled'
          ORDER BY s1.created_at LIMIT 1) s ON true
        LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id
        LEFT JOIN LATERAL (
          SELECT MIN(h.changed_at) AS confirmed_at FROM order_status_history h
          WHERE h.order_id = o.id AND h.to_status = 'confirmed') c ON true`,
      org: 'o.organisation_id',
      where: ['o.is_split_parent = false', `o.status <> 'cancelled'`],
      groupBys: [
        g('channel', 'Channel', 'o.channel'),
        g('location', 'Location', `COALESCE(l.name, '(none)')`),
        g('courier', 'Courier', `COALESCE(ca.label, s.courier_code, '(not shipped)')`),
        ...timeGroups(ORDER_DATE),
      ],
      measures: [
        m('orders', 'Orders', 'count', count()),
        m(
          'confirmed_in_sla_pct',
          'Confirmed in SLA %',
          'percent',
          pct(
            count('c.confirmed_at <= o.process_by'),
            count('c.confirmed_at IS NOT NULL AND o.process_by IS NOT NULL'),
          ),
        ),
        m(
          'shipped_in_sla_pct',
          'Shipped in SLA %',
          'percent',
          pct(
            count('s.picked_up_at <= o.ship_by'),
            count('s.picked_up_at IS NOT NULL AND o.ship_by IS NOT NULL'),
          ),
        ),
        m(
          'delivered_in_promise_pct',
          'Delivered in promise %',
          'percent',
          pct(
            count(`${ist('s.delivered_at')} <= o.promise_date`),
            count('s.delivered_at IS NOT NULL AND o.promise_date IS NOT NULL'),
          ),
        ),
        m(
          'breaches',
          'SLA breaches',
          'count',
          `COALESCE(SUM((SELECT COUNT(*) FROM sla_breaches b WHERE b.order_id = o.id)), 0)::int`,
        ),
      ],
    },
    {
      from: `sla_breaches b JOIN orders o ON o.id = b.order_id
        LEFT JOIN locations l ON l.id = o.ship_from_location_id`,
      org: 'b.organisation_id',
      groupBys: [
        g('breach_reason', 'Breach reason', `COALESCE(b.reason_code, '(not resolved)')`),
        g('breach_kind', 'Breach kind', 'b.kind'),
      ],
      measures: [
        m('breaches', 'Breaches', 'count', count()),
        m('resolved', 'Resolved', 'count', count('b.resolved_at IS NOT NULL')),
        m(
          'avg_resolution_hours',
          'Avg resolution (hours)',
          'hours',
          hoursAvg('b.resolved_at - b.breached_at', 'b.resolved_at IS NOT NULL'),
        ),
      ],
    },
  ],
};

const shipmentSummary: ReportDef = {
  code: 'shipment_summary',
  title: 'Shipment summary',
  description:
    'Forward shipments, delivered, in transit, RTO, lost; delivered % of picked-up shipments, average TAT from pickup to delivery and first-attempt delivery rate.',
  dateExpr: SHIP_DATE,
  defaultGroupBy: 'courier',
  filters: shipmentFilters,
  grains: [
    {
      from: SHIPMENTS_FROM,
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, `s.status <> 'cancelled'`],
      groupBys: [
        g('courier', 'Courier', courierLabel),
        g('mode', 'Mode', `COALESCE(s.mode, '(none)')`),
        g('zone', 'Zone', `COALESCE(s.zone, '(none)')`),
        g('state', 'Destination state', `COALESCE(s.destination_state, '(none)')`),
        g('lane', 'Lane (origin → destination prefix)', lane),
        ...timeGroups(SHIP_DATE),
      ],
      measures: [
        m('shipments', 'Shipments', 'count', count()),
        m('delivered', 'Delivered', 'count', count(DELIVERED)),
        m(
          'in_transit',
          'In transit',
          'count',
          count(`s.status IN ('picked_up', 'in_transit', 'out_for_delivery', 'ndr')`),
        ),
        m('rto', 'RTO', 'count', count(RTO)),
        m('lost', 'Lost / damaged', 'count', count(`s.status IN ('lost', 'damaged')`)),
        ...deliveryMeasures,
        m(
          'first_attempt_pct',
          'First-attempt delivery %',
          'percent',
          pct(count(`${DELIVERED} AND COALESCE(s.attempts, 1) <= 1`), count(DELIVERED)),
        ),
      ],
    },
  ],
};

const courierScorecard: ReportDef = {
  code: 'courier_scorecard',
  title: 'Courier performance scorecard',
  description:
    'Delivered %, TAT, RTO %, NDR %, NDR → delivery conversion, pickup adherence (picked up within 24 h of the label), weight dispute rate and expected freight per shipment.',
  dateExpr: SHIP_DATE,
  defaultGroupBy: 'courier',
  filters: shipmentFilters,
  grains: [
    {
      from: `${SHIPMENTS_FROM}
        LEFT JOIN LATERAL (SELECT COUNT(*)::int AS n FROM ndr_cases nc WHERE nc.shipment_id = s.id) nd ON true`,
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, `s.status <> 'cancelled'`],
      groupBys: [
        g('courier', 'Courier', courierLabel),
        g('lane', 'Lane (origin → destination prefix)', lane),
        g('mode', 'Mode', `COALESCE(s.mode, '(none)')`),
      ],
      measures: [
        m('shipments', 'Shipments', 'count', count()),
        ...deliveryMeasures,
        m('rto_pct', 'RTO %', 'percent', pct(count(RTO), count(PICKED))),
        m('ndr_pct', 'NDR %', 'percent', pct(count('nd.n > 0'), count(PICKED))),
        m(
          'ndr_conversion_pct',
          'NDR → delivered %',
          'percent',
          pct(count(`nd.n > 0 AND ${DELIVERED}`), count('nd.n > 0')),
        ),
        m(
          'pickup_adherence_pct',
          'Pickup adherence %',
          'percent',
          pct(
            count(`s.picked_up_at <= s.label_generated_at + interval '24 hours'`),
            count('s.picked_up_at IS NOT NULL AND s.label_generated_at IS NOT NULL'),
          ),
        ),
        m(
          'weight_dispute_pct',
          'Weight dispute %',
          'percent',
          pct(count('s.weight_variance_flag'), count()),
        ),
        m(
          'expected_freight_per_shipment_paise',
          'Expected freight / shipment',
          'paise',
          'ROUND(AVG(s.expected_freight_paise))::bigint',
        ),
      ],
    },
  ],
};

const NDR_DELIVERED = `(n.outcome = 'delivered' OR n.status = 'delivered_after_ndr')`;
const NDR_RTO = `(n.outcome = 'rto' OR n.status = 'converted_to_rto')`;

const ndrAnalysis: ReportDef = {
  code: 'ndr_analysis',
  title: 'NDR analysis',
  description:
    'NDR cases by reason, attempt, courier; customer response rate, outcome (delivered or RTO) and time to action.',
  dateExpr: ist('n.raised_at'),
  defaultGroupBy: 'reason',
  filters: [
    f('courierAccountId', 'Courier', 'n.courier_account_id = ?::uuid', 'uuid'),
    f('locationId', 'Location', 'n.location_id = ?::uuid', 'uuid'),
    f('reason', 'Reason', 'n.reason_code = ?'),
  ],
  grains: [
    {
      from: `ndr_cases n
        LEFT JOIN courier_accounts ca ON ca.id = n.courier_account_id
        LEFT JOIN locations l ON l.id = n.location_id`,
      org: 'n.organisation_id',
      groupBys: [
        g('reason', 'Reason', `COALESCE(n.reason_code, '(unknown)')`),
        g('courier', 'Courier', `COALESCE(ca.label, '(none)')`),
        g('location', 'Location', `COALESCE(l.name, '(none)')`),
        g('attempt', 'Attempt', `n.attempt_no::text`),
        ...timeGroups(ist('n.raised_at')),
      ],
      measures: [
        m('cases', 'NDR cases', 'count', count()),
        m(
          'response_rate_pct',
          'Response rate %',
          'percent',
          pct(count('n.customer_response IS NOT NULL'), count(`n.contact_status <> 'none'`)),
        ),
        m('delivered', 'Delivered after NDR', 'count', count(NDR_DELIVERED)),
        m('rto', 'Converted to RTO', 'count', count(NDR_RTO)),
        m(
          'delivered_pct',
          'Delivered % (of closed)',
          'percent',
          pct(count(NDR_DELIVERED), count(`${NDR_DELIVERED} OR ${NDR_RTO}`)),
        ),
        m(
          'avg_hours_to_action',
          'Avg time to action (hours)',
          'hours',
          hoursAvg('n.action_sent_at - n.raised_at', 'n.action_sent_at IS NOT NULL'),
        ),
      ],
    },
  ],
};

const rtoFrom = (
  lines: boolean,
) => `${lines ? 'shipment_items si JOIN shipments s ON s.id = si.shipment_id JOIN order_lines ol ON ol.id = si.order_line_id' : 'shipments s'}
  JOIN orders o ON o.id = s.order_id
  LEFT JOIN pincodes p ON p.pincode = s.destination_pincode
  LEFT JOIN rto_cases r ON r.shipment_id = s.id`;

const rtoAnalysis: ReportDef = {
  code: 'rto_analysis',
  title: 'RTO analysis',
  description:
    'RTO count, value and rate of picked-up forward shipments by pincode, pincode class, state, SKU, payment mode, reason and channel.',
  dateExpr: SHIP_DATE,
  defaultGroupBy: 'state',
  filters: [
    f('channel', 'Channel', 'o.channel = ?'),
    f('state', 'Destination state', 's.destination_state = ?'),
    f('paymentMode', 'Payment mode', 's.payment_mode = ?', 'enum', ['cod', 'prepaid']),
    f('courierAccountId', 'Courier', 's.courier_account_id = ?::uuid', 'uuid'),
  ],
  grains: [
    {
      from: rtoFrom(false),
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, PICKED],
      groupBys: [
        g('pincode', 'Pincode', `COALESCE(s.destination_pincode, '(none)')`),
        g(
          'pincode_class',
          'Pincode class',
          `CASE WHEN p.pincode IS NULL THEN 'unknown' WHEN p.is_metro THEN 'metro' ELSE 'non_metro' END`,
        ),
        g('state', 'Destination state', `COALESCE(s.destination_state, '(none)')`),
        g('payment_mode', 'Payment mode', `COALESCE(s.payment_mode, '(none)')`),
        g('reason', 'RTO reason', `COALESCE(r.reason, '(not RTO)')`),
        g('channel', 'Channel', 'o.channel'),
      ],
      measures: [
        m('shipments', 'Shipments', 'count', count()),
        m('rto', 'RTO', 'count', count(RTO)),
        m(
          'rto_value_paise',
          'RTO order value',
          'paise',
          `COALESCE(SUM(o.total_paise) FILTER (WHERE ${RTO}), 0)::bigint`,
        ),
        m('rto_pct', 'RTO %', 'percent', pct(count(RTO), count())),
      ],
    },
    {
      from: rtoFrom(true),
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, PICKED],
      groupBys: [g('sku', 'SKU', 'ol.sku')],
      measures: [
        m('shipments', 'Shipments', 'count', 'COUNT(DISTINCT s.id)::int'),
        m('rto', 'RTO', 'count', `COUNT(DISTINCT s.id) FILTER (WHERE ${RTO})::int`),
        m(
          'rto_value_paise',
          'RTO line value',
          'paise',
          `COALESCE(SUM(ol.line_total_paise) FILTER (WHERE ${RTO}), 0)::bigint`,
        ),
        m(
          'rto_pct',
          'RTO %',
          'percent',
          pct(`COUNT(DISTINCT s.id) FILTER (WHERE ${RTO})`, 'COUNT(DISTINCT s.id)'),
        ),
      ],
    },
  ],
};

const returnsAnalysis: ReportDef = {
  code: 'returns_analysis',
  title: 'Returns analysis',
  description:
    'Returns and returned units by reason, SKU, channel and QC outcome, with the refund value proposed per item.',
  dateExpr: ist('r.created_at'),
  defaultGroupBy: 'reason',
  filters: [
    f('channel', 'Channel', 'r.channel = ?'),
    f('reason', 'Reason', 'COALESCE(ri.reason_code, r.reason_code) = ?'),
    f('sku', 'SKU', 'ri.sku = ?'),
  ],
  grains: [
    {
      from: `return_items ri JOIN returns r ON r.id = ri.return_id`,
      org: 'r.organisation_id',
      groupBys: [
        g('reason', 'Reason', `COALESCE(ri.reason_code, r.reason_code, '(none)')`),
        g('sku', 'SKU', 'ri.sku'),
        g('channel', 'Channel', `COALESCE(r.channel, '(none)')`),
        g('qc', 'QC result', `COALESCE(r.qc_result, '(pending)')`),
        g('status', 'Status', 'r.status'),
        ...timeGroups(ist('r.created_at')),
      ],
      measures: [
        m('returns', 'Returns', 'count', 'COUNT(DISTINCT r.id)::int'),
        m('units', 'Units', 'count', 'COALESCE(SUM(ri.qty), 0)::int'),
        m('refund_paise', 'Refund value', 'paise', sum('ri.unit_refund_paise * ri.qty')),
        m(
          'qc_failed',
          'QC failed',
          'count',
          `COUNT(DISTINCT r.id) FILTER (WHERE r.qc_result = 'qc_failed' OR r.status = 'qc_failed')::int`,
        ),
      ],
    },
  ],
};

const REFUND_HOURS = `EXTRACT(EPOCH FROM f.completed_at - f.created_at) / 3600`;

const refundRegister: ReportDef = {
  code: 'refund_register',
  title: 'Refund register',
  description:
    'Every refund with source, status, amount, approvers and time to execute; or totals by source / status.',
  dateExpr: ist('f.created_at'),
  defaultGroupBy: ROWS,
  filters: [
    f('source', 'Source', 'f.source = ?', 'enum', [
      'gateway',
      'marketplace',
      'bank_transfer',
      'store_credit',
    ]),
    f('status', 'Status', 'f.status = ?', 'enum', [
      'pending_approval',
      'approved',
      'rejected',
      'processing',
      'completed',
      'failed',
    ]),
  ],
  grains: [
    {
      from: `refunds f LEFT JOIN orders o ON o.id = f.order_id`,
      org: 'f.organisation_id',
      groupBys: [
        g('source', 'Source', 'f.source'),
        g('status', 'Status', 'f.status'),
        ...timeGroups(ist('f.created_at')),
      ],
      measures: [
        m('refunds', 'Refunds', 'count', count()),
        m('amount_paise', 'Amount', 'paise', sum('f.amount_paise')),
        m(
          'completed_paise',
          'Completed amount',
          'paise',
          `COALESCE(SUM(f.amount_paise) FILTER (WHERE f.status = 'completed'), 0)::bigint`,
        ),
        m(
          'avg_hours_to_execute',
          'Avg time to execute (hours)',
          'hours',
          hoursAvg('f.completed_at - f.created_at', 'f.completed_at IS NOT NULL'),
        ),
      ],
      detail: [
        m('refund_no', 'Refund no', 'text', 'f.refund_no'),
        m('order_no', 'Order no', 'text', 'o.order_no'),
        m('source', 'Source', 'text', 'f.source'),
        m('status', 'Status', 'text', 'f.status'),
        m('amount_paise', 'Amount', 'paise', 'f.amount_paise'),
        m('reason', 'Reason', 'text', 'f.reason'),
        m(
          'approvers',
          'Approvals',
          'text',
          `(SELECT string_agg(COALESCE(a.by, 'system') || ': ' || a.decision, '; ' ORDER BY a.at) FROM refund_approvals a WHERE a.refund_id = f.id)`,
        ),
        m('requested_at', 'Requested at', 'date', 'f.created_at'),
        m('completed_at', 'Completed at', 'date', 'f.completed_at'),
        m('hours_to_execute', 'Hours to execute', 'hours', `ROUND((${REFUND_HOURS})::numeric, 1)`),
      ],
      detailOrder: 'f.created_at DESC, f.id',
    },
  ],
};

const pincodePerformance: ReportDef = {
  code: 'pincode_performance',
  title: 'Pincode performance',
  description:
    'Orders, delivered %, RTO % and average TAT per destination pincode (and per pincode × courier).',
  dateExpr: SHIP_DATE,
  defaultGroupBy: 'pincode',
  filters: shipmentFilters,
  grains: [
    {
      from: SHIPMENTS_FROM,
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, `s.status <> 'cancelled'`, PICKED],
      groupBys: [
        g('pincode', 'Pincode', `COALESCE(s.destination_pincode, '(none)')`),
        g(
          'pincode_courier',
          'Pincode × courier',
          `COALESCE(s.destination_pincode, '(none)') || ' · ' || ${courierLabel}`,
        ),
        g('courier', 'Courier', courierLabel),
        g('state', 'Destination state', `COALESCE(s.destination_state, '(none)')`),
      ],
      measures: [
        m('orders', 'Orders', 'count', 'COUNT(DISTINCT s.order_id)::int'),
        m('shipments', 'Shipments', 'count', count()),
        ...deliveryMeasures,
        m('rto_pct', 'RTO %', 'percent', pct(count(RTO), count())),
      ],
    },
  ],
};

const channelSyncHealth: ReportDef = {
  code: 'channel_sync_health',
  title: 'Channel sync health',
  description:
    'Orders synced per channel per day, orders held for unmapped listings and sync errors. Connection-level failures and inventory push errors appear once channel connections are set up.',
  dateExpr: ist('o.created_at'),
  defaultGroupBy: 'channel',
  filters: [f('channel', 'Channel', 'o.channel = ?')],
  grains: [
    {
      from: 'orders o',
      org: 'o.organisation_id',
      where: [`o.channel <> 'manual'`],
      groupBys: [g('channel', 'Channel', 'o.channel'), ...timeGroups(ist('o.created_at'))],
      measures: [
        m('orders_synced', 'Orders synced', 'count', count()),
        m(
          'unmapped',
          'Held: unmapped listing',
          'count',
          count(`'unmapped_sku' = ANY(o.exceptions)`),
        ),
        m('sync_errors', 'Sync errors', 'count', count(`'sync_error' = ANY(o.exceptions)`)),
      ],
    },
  ],
};

const expectedFreight: ReportDef = {
  code: 'expected_freight',
  title: 'Expected freight',
  description:
    'Expected shipping cost, COD fee, fuel surcharge and GST by courier and zone, from the rate card at label time. Actuals and variance appear once Recon matches courier invoices.',
  dateExpr: SHIP_DATE,
  defaultGroupBy: 'courier',
  filters: shipmentFilters,
  grains: [
    {
      from: SHIPMENTS_FROM,
      org: 's.organisation_id',
      where: [`s.direction = 'forward'`, `s.status <> 'cancelled'`],
      groupBys: [
        g('courier', 'Courier', courierLabel),
        g('zone', 'Zone', `COALESCE(s.zone, '(none)')`),
        ...timeGroups(SHIP_DATE),
      ],
      measures: [
        m('shipments', 'Shipments', 'count', count()),
        m('freight_paise', 'Expected freight', 'paise', sum('s.expected_freight_paise')),
        m('cod_fee_paise', 'Expected COD fee', 'paise', sum('s.expected_cod_fee_paise')),
        m('fuel_paise', 'Expected fuel surcharge', 'paise', sum('s.expected_fuel_paise')),
        m('gst_paise', 'Expected GST', 'paise', sum('s.expected_gst_paise')),
        m(
          'rto_paise',
          'Expected RTO freight (RTO shipments)',
          'paise',
          `COALESCE(SUM(s.expected_rto_paise) FILTER (WHERE ${RTO}), 0)::bigint`,
        ),
        m(
          'per_shipment_paise',
          'Expected total / shipment',
          'paise',
          `ROUND(AVG(COALESCE(s.expected_freight_paise, 0) + COALESCE(s.expected_cod_fee_paise, 0) + COALESCE(s.expected_fuel_paise, 0) + COALESCE(s.expected_gst_paise, 0)))::bigint`,
        ),
      ],
    },
  ],
};

const ev = (col: string) => sum(`COALESCE(ol.expected_${col}_paise, 0)`);
const NET_LINE = 'ol.qty_ordered * ol.unit_price_paise - ol.discount_paise';

const expectedMargin: ReportDef = {
  code: 'expected_margin',
  title: 'Expected margin',
  description:
    'Expected margin ladder: net price less platform fee, gateway fee, shipping, packaging, return cost and COGS (lines with computed expected values; cancelled orders excluded).',
  dateExpr: ORDER_DATE,
  defaultGroupBy: 'channel',
  filters: [...orderFilters, f('sku', 'SKU', 'ol.sku = ?')],
  grains: [
    {
      from: 'order_lines ol JOIN orders o ON o.id = ol.order_id',
      org: 'o.organisation_id',
      where: [
        `o.status <> 'cancelled'`,
        'o.is_split_parent = false',
        'ol.expected_rule_version IS NOT NULL',
      ],
      groupBys: [
        g('channel', 'Channel', 'o.channel'),
        g('sku', 'SKU', 'ol.sku'),
        ...timeGroups(ORDER_DATE),
      ],
      measures: [
        m('orders', 'Orders', 'count', 'COUNT(DISTINCT o.id)::int'),
        m('net_price_paise', 'Net price', 'paise', sum(NET_LINE)),
        m('platform_fee_paise', 'Platform fee', 'paise', ev('platform_fee')),
        m('gateway_fee_paise', 'Gateway fee', 'paise', ev('gateway_fee')),
        m('shipping_paise', 'Shipping', 'paise', ev('shipping')),
        m('packaging_paise', 'Packaging', 'paise', ev('packaging')),
        m('return_cost_paise', 'Return cost', 'paise', ev('return_cost')),
        m('cogs_paise', 'COGS', 'paise', ev('cogs')),
        m('margin_paise', 'Expected margin', 'paise', ev('margin')),
        m(
          'margin_pct',
          'Margin %',
          'percent',
          pct(`SUM(COALESCE(ol.expected_margin_paise, 0))`, `SUM(${NET_LINE})`),
        ),
      ],
    },
  ],
};

const NEW_CUSTOMER = `${ist('c.first_order_at')} BETWEEN $2::date AND $3::date`;

const customerSummary: ReportDef = {
  code: 'customer_summary',
  title: 'Customer summary',
  description:
    'Customers ordering in the period, new (first order in the period) versus repeat, repeat rate, orders per customer and customers with an RTO.',
  dateExpr: ORDER_DATE,
  defaultGroupBy: 'channel',
  filters: orderFilters,
  grains: [
    {
      from: 'orders o LEFT JOIN customers c ON c.id = o.customer_party_id',
      org: 'o.organisation_id',
      where: [
        `o.status <> 'cancelled'`,
        'o.is_split_parent = false',
        'o.customer_party_id IS NOT NULL',
      ],
      groupBys: [g('channel', 'Channel', 'o.channel'), ...timeGroups(ORDER_DATE)],
      measures: [
        m('customers', 'Customers', 'count', 'COUNT(DISTINCT o.customer_party_id)::int'),
        m(
          'new_customers',
          'New',
          'count',
          `COUNT(DISTINCT o.customer_party_id) FILTER (WHERE ${NEW_CUSTOMER})::int`,
        ),
        m(
          'repeat_customers',
          'Repeat',
          'count',
          `COUNT(DISTINCT o.customer_party_id) FILTER (WHERE NOT (${NEW_CUSTOMER}))::int`,
        ),
        m(
          'repeat_rate_pct',
          'Repeat rate %',
          'percent',
          pct(
            `COUNT(DISTINCT o.customer_party_id) FILTER (WHERE NOT (${NEW_CUSTOMER}))`,
            'COUNT(DISTINCT o.customer_party_id)',
          ),
        ),
        m('orders', 'Orders', 'count', count()),
        m(
          'orders_per_customer',
          'Orders per customer',
          'number',
          `ROUND(COUNT(*)::numeric / NULLIF(COUNT(DISTINCT o.customer_party_id), 0), 2)`,
        ),
        m(
          'rto_customers',
          'Customers with an RTO',
          'count',
          `COUNT(DISTINCT o.customer_party_id) FILTER (WHERE c.rto_count > 0)::int`,
        ),
      ],
    },
  ],
};

const manifestRegister: ReportDef = {
  code: 'manifest_register',
  title: 'Manifest register',
  description: 'Manifests per day per courier with shipment counts and pickup status.',
  dateExpr: ist('m.created_at'),
  defaultGroupBy: ROWS,
  filters: [
    f('locationId', 'Location', 'm.location_id = ?::uuid', 'uuid'),
    f('courierAccountId', 'Courier', 'm.courier_account_id = ?::uuid', 'uuid'),
  ],
  grains: [
    {
      from: `manifests m
        LEFT JOIN locations l ON l.id = m.location_id
        LEFT JOIN courier_accounts ca ON ca.id = m.courier_account_id
        LEFT JOIN pickups p ON p.id = m.pickup_id`,
      org: 'm.organisation_id',
      groupBys: [
        g('location', 'Location', `COALESCE(l.name, '(none)')`),
        g('courier', 'Courier', `COALESCE(ca.label, '(none)')`),
        ...timeGroups(ist('m.created_at')),
      ],
      measures: [
        m('manifests', 'Manifests', 'count', count()),
        m('shipments', 'Shipments', 'count', 'COALESCE(SUM(m.shipment_count), 0)::int'),
        m('closed', 'Closed', 'count', count('m.closed_at IS NOT NULL')),
        m('picked_up', 'Picked up', 'count', count('m.picked_up_at IS NOT NULL')),
        m('pickups_missed', 'Pickups missed', 'count', count(`p.status = 'missed'`)),
      ],
      detail: [
        m('manifest_no', 'Manifest no', 'text', 'm.manifest_no'),
        m('pickup_date', 'Pickup date', 'text', `to_char(m.pickup_date, 'YYYY-MM-DD')`),
        m('location', 'Location', 'text', 'l.name'),
        m('courier', 'Courier', 'text', 'ca.label'),
        m('shipments', 'Shipments', 'count', 'm.shipment_count'),
        m('status', 'Status', 'text', 'm.status'),
        m('pickup_status', 'Pickup status', 'text', 'p.status'),
        m('closed_at', 'Closed at', 'date', 'm.closed_at'),
        m('picked_up_at', 'Picked up at', 'date', 'm.picked_up_at'),
      ],
      detailOrder: 'm.created_at DESC, m.id',
    },
  ],
};

const exceptionLog: ReportDef = {
  code: 'exception_log',
  title: 'Exception log',
  description:
    'Exceptions by kind: open order exceptions (unmapped SKU, invalid address, label failure, tax mismatch …), SLA breaches and holds, with age and resolution time.',
  dateExpr: ist('x.raised_at'),
  defaultGroupBy: 'kind',
  filters: [
    f('channel', 'Channel', 'x.channel = ?'),
    f('locationId', 'Location', 'x.location_id = ?::uuid', 'uuid'),
  ],
  grains: [
    {
      from: `(
        SELECT o.organisation_id, e::text AS kind, o.created_at AS raised_at, NULL::timestamptz AS resolved_at,
               o.channel, o.ship_from_location_id AS location_id
          FROM orders o CROSS JOIN LATERAL unnest(o.exceptions) e
        UNION ALL
        SELECT b.organisation_id, 'sla_' || b.kind, b.breached_at, b.resolved_at, o.channel, o.ship_from_location_id
          FROM sla_breaches b JOIN orders o ON o.id = b.order_id
        UNION ALL
        SELECT h.organisation_id, 'hold_' || h.reason_code, h.placed_at, h.released_at, o.channel, o.ship_from_location_id
          FROM order_holds h JOIN orders o ON o.id = h.order_id
      ) x`,
      org: 'x.organisation_id',
      groupBys: [
        g('kind', 'Kind', 'x.kind'),
        g('channel', 'Channel', 'x.channel'),
        ...timeGroups(ist('x.raised_at')),
      ],
      measures: [
        m('exceptions', 'Exceptions', 'count', count()),
        m('open', 'Open', 'count', count('x.resolved_at IS NULL')),
        m('resolved', 'Resolved', 'count', count('x.resolved_at IS NOT NULL')),
        m(
          'avg_open_age_hours',
          'Avg age of open (hours)',
          'hours',
          hoursAvg('now() - x.raised_at', 'x.resolved_at IS NULL'),
        ),
        m(
          'avg_resolution_hours',
          'Avg resolution (hours)',
          'hours',
          hoursAvg('x.resolved_at - x.raised_at', 'x.resolved_at IS NOT NULL'),
        ),
      ],
    },
  ],
};

const invoiceRegister: ReportDef = {
  code: 'invoice_register',
  title: 'GST invoice register',
  description:
    'GST-ready invoice register: invoice no, date, GSTIN, place of supply, taxable value, CGST, SGST, IGST, IRN.',
  dateExpr: 'i.invoice_date',
  defaultGroupBy: ROWS,
  filters: [
    f('gstin', 'GSTIN', 'i.gstin = ?'),
    f('status', 'Status', 'i.status = ?', 'enum', ['draft', 'issued', 'cancelled']),
    f('supplyType', 'Supply type', 'i.supply_type = ?', 'enum', ['intra', 'inter']),
  ],
  grains: [
    {
      from: 'invoices i JOIN orders o ON o.id = i.order_id',
      org: 'i.organisation_id',
      groupBys: [
        g('gstin', 'GSTIN', 'i.gstin'),
        g('place_of_supply', 'Place of supply', 'i.place_of_supply_state'),
        g('supply_type', 'Supply type', 'i.supply_type'),
        g('status', 'Status', 'i.status'),
        ...timeGroups('i.invoice_date'),
      ],
      measures: [
        m('invoices', 'Invoices', 'count', count()),
        m('taxable_paise', 'Taxable value', 'paise', sum('i.taxable_paise')),
        m('cgst_paise', 'CGST', 'paise', sum('i.cgst_paise')),
        m('sgst_paise', 'SGST', 'paise', sum('i.sgst_paise')),
        m('igst_paise', 'IGST', 'paise', sum('i.igst_paise')),
        m('cess_paise', 'Cess', 'paise', sum('i.cess_paise')),
        m('total_paise', 'Invoice total', 'paise', sum('i.total_paise')),
      ],
      detail: [
        m('invoice_no', 'Invoice no', 'text', 'i.invoice_no'),
        m('invoice_date', 'Invoice date', 'text', `to_char(i.invoice_date, 'YYYY-MM-DD')`),
        m('order_no', 'Order no', 'text', 'o.order_no'),
        m('gstin', 'GSTIN', 'text', 'i.gstin'),
        m('buyer_gstin', 'Buyer GSTIN', 'text', 'i.buyer_gstin'),
        m(
          'place_of_supply',
          'Place of supply',
          'text',
          `i.place_of_supply_state || COALESCE(' (' || i.place_of_supply_code || ')', '')`,
        ),
        m('supply_type', 'Supply type', 'text', 'i.supply_type'),
        m('taxable_paise', 'Taxable value', 'paise', 'i.taxable_paise'),
        m('cgst_paise', 'CGST', 'paise', 'i.cgst_paise'),
        m('sgst_paise', 'SGST', 'paise', 'i.sgst_paise'),
        m('igst_paise', 'IGST', 'paise', 'i.igst_paise'),
        m('cess_paise', 'Cess', 'paise', 'i.cess_paise'),
        m('round_off_paise', 'Round-off', 'paise', 'i.round_off_paise'),
        m('total_paise', 'Invoice total', 'paise', 'i.total_paise'),
        m('irn', 'IRN', 'text', 'i.irn'),
        m('einvoice_status', 'e-invoice', 'text', 'i.einvoice_status'),
        m('eway_bill_no', 'e-way bill', 'text', 'i.eway_bill_no'),
        m('status', 'Status', 'text', 'i.status'),
      ],
      detailOrder: 'i.invoice_date DESC, i.invoice_no DESC',
    },
  ],
};

export const REPORTS: readonly ReportDef[] = [
  orderSummary,
  orderPipeline,
  slaPerformance,
  shipmentSummary,
  courierScorecard,
  ndrAnalysis,
  rtoAnalysis,
  returnsAnalysis,
  refundRegister,
  pincodePerformance,
  channelSyncHealth,
  expectedFreight,
  expectedMargin,
  customerSummary,
  manifestRegister,
  exceptionLog,
  invoiceRegister,
];

/** `reports.oms.order_summary` or `order_summary` → the definition. */
export function findReport(code: string): ReportDef | undefined {
  const short = code.startsWith(REPORT_PREFIX) ? code.slice(REPORT_PREFIX.length) : code;
  return REPORTS.find((r) => r.code === short);
}
