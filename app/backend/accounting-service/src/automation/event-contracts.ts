import { EventEnvelope } from '../posting/template';

/**
 * What OMS, WMS and Recon send Books (Spec 3 §9, §13). Envelope: `@oms/shared-types`
 * `DomainEvent` (id, type, entity_id, occurred_at, data). Conventions for `data`:
 *
 * - Money in whole paise (`*_paise`, integers); GST already split by the sender into
 *   CGST + SGST or IGST from the place of supply.
 * - Dates as `YYYY-MM-DD` (India date); instants as ISO 8601.
 * - Names that pick an account (`gateway`, `courier`, `platform`, `fee_type`, `channel`)
 *   are short lower-case codes (`razorpay`, `delhivery`, `amazon`). Books looks for an
 *   account with that sub-key (Gateway receivables › razorpay) and falls back to the
 *   parent account, so a new courier works before the accountant adds its own account.
 * - Every event that clears a control account lists what it clears per order, AWB or
 *   settlement, so the control account ties item by item (Spec 3 §8.3 tie-outs).
 *
 * The types document the contract and are checked by the sample events below, which the
 * default rules are tested against (`default-rules.spec.ts`). They move to
 * `@oms/shared-types` when the sending teams adopt them (roadmap step 3).
 */

export interface GstSplit {
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  cess_paise?: number;
}

export interface SaleTotals extends GstSplit {
  /** Taxable value of the goods (after discounts). */
  goods_taxable_paise: number;
  /** Taxable value of shipping or COD charges billed to the buyer. */
  shipping_taxable_paise: number;
  /** Rounding added to (positive) or taken from (negative) the total. */
  round_off_paise: number;
  /** What the buyer owes: taxable values + GST + round off. */
  total_paise: number;
}

export interface SaleLine extends GstSplit {
  sku?: string;
  description: string;
  hsn: string;
  quantity: number;
  unit_price_paise: number;
  discount_paise?: number;
  taxable_paise: number;
  /** GST rate in basis points (1800 = 18 %). */
  rate_bp: number;
  /** Shipping or COD charge line (SAC 9965/9968), credited to Shipping charges collected. */
  is_shipping?: boolean;
}

export type SaleChannel = 'website' | 'marketplace' | 'quick_commerce';
export type PaymentMode = 'prepaid' | 'cod' | 'marketplace';

/** `oms.order.invoiced`: OMS issued the GST invoice at dispatch. */
export interface OrderInvoiced {
  order_id: string;
  order_no?: string;
  invoice_id: string;
  /** OMS's GST invoice number (its own series). */
  invoice_no: string;
  invoice_date: string;
  channel: SaleChannel;
  /** `website` for own channels; the platform code otherwise (`amazon`, `flipkart`). */
  platform: string;
  payment_mode: PaymentMode;
  /** Prepaid orders: gateway code (`razorpay`). */
  gateway?: string;
  /** COD orders: courier collecting the cash (`delhivery`). */
  courier?: string;
  /** GSTIN the invoice is issued from; must be one of the company's GST registrations. */
  seller_gstin: string;
  /** Two-digit state code. */
  place_of_supply: string;
  buyer: {
    name: string;
    /** Present for B2B buyers: the invoice is then B2B (GSTR-1 table 4A, e-invoice). */
    gstin?: string | null;
    state_code: string;
    email?: string;
    phone?: string;
  };
  lines: SaleLine[];
  totals: SaleTotals;
}

/** `oms.shipment.delivered`. Posts only when revenue is recognised at delivery. */
export interface ShipmentDelivered {
  order_id: string;
  invoice_id: string;
  delivered_on: string;
  channel: SaleChannel;
  payment_mode: PaymentMode;
  totals: Pick<SaleTotals, 'goods_taxable_paise' | 'shipping_taxable_paise'>;
}

/** `oms.shipment.picked_up`: freight accrued at the rate card's expected cost. */
export interface ShipmentPickedUp {
  shipment_id: string;
  awb: string;
  order_id: string;
  courier: string;
  picked_up_at: string;
  expected_freight_paise: number;
}

/**
 * Reversal of a sale: `oms.order.cancelled` (after invoice), `oms.shipment.rto_delivered`
 * and `wms.return.received`. Amounts are what is reversed (all of it, or the returned
 * lines); Books issues a GST credit note against the original invoice.
 */
export interface SaleReversal {
  order_id: string;
  /** OMS invoice id of the original `oms.order.invoiced`. */
  invoice_id: string;
  reversal_id: string;
  reversal_date: string;
  channel: SaleChannel;
  platform: string;
  payment_mode: PaymentMode;
  gateway?: string;
  courier?: string;
  lines: SaleLine[];
  totals: SaleTotals;
}

export interface RtoDelivered extends SaleReversal {
  awb: string;
  /** Expected RTO freight from the rate card, accrued like forward freight. */
  expected_rto_cost_paise: number;
}

/** `oms.refund.executed`: the refund owed to a website customer was paid. */
export interface RefundExecuted {
  refund_id: string;
  order_id: string;
  refunded_on: string;
  amount_paise: number;
  /** `gateway`: reversed through the gateway (comes off its payout); `bank`: paid by us. */
  via: 'gateway' | 'bank' | 'marketplace';
  gateway?: string;
}

/** `wms.package.packed`: cost of goods sold at FIFO cost from WMS. */
export interface PackagePacked {
  package_id: string;
  order_id: string;
  warehouse: string;
  packed_at: string;
  cost_paise: number;
}

/** `wms.return.graded`. */
export interface ReturnGraded {
  return_id: string;
  order_id: string;
  warehouse: string;
  graded_at: string;
  grade: 'restock' | 'scrap';
  cost_paise: number;
}

/** `wms.stock.adjusted`. `value_paise` is signed: negative for a loss, positive for a gain. */
export interface StockAdjusted {
  adjustment_id: string;
  warehouse: string;
  adjusted_at: string;
  reason: 'count' | 'shrinkage' | 'damage' | 'found';
  value_paise: number;
}

/** `wms.transfer.dispatched` and `wms.transfer.received` between warehouses of one company. */
export interface TransferMoved {
  transfer_id: string;
  from_warehouse: string;
  to_warehouse: string;
  moved_at: string;
  value_paise: number;
  /** Transfers between companies are sales and purchases instead; no rule posts them. */
  inter_entity?: boolean;
}

export interface OrderAmount {
  order_id: string;
  /** What this settlement clears for the order (negative for a refund taken back). */
  amount_paise: number;
}

/** `recon.settlement.matched` with `kind: 'marketplace'`. */
export interface MarketplaceSettlement {
  kind: 'marketplace';
  settlement_id: string;
  platform: string;
  payout_date: string;
  utr?: string;
  net_payout_paise: number;
  fees: Array<{ fee_type: string; amount_paise: number }>;
  gst_on_fees: GstSplit;
  /** GST TCS (section 52) the platform collected. */
  tcs_paise: number;
  /** Income-tax TDS under 194-O. */
  tds_paise: number;
  /** Differences Recon accepted, to Fee true-up (signed). */
  trueup_paise?: number;
  orders: OrderAmount[];
}

/** `recon.settlement.matched` with `kind: 'gateway'`. */
export interface GatewaySettlement {
  kind: 'gateway';
  settlement_id: string;
  gateway: string;
  payout_date: string;
  utr?: string;
  net_payout_paise: number;
  mdr_paise: number;
  gst_on_mdr: GstSplit;
  chargebacks_paise?: number;
  orders: OrderAmount[];
}

/** `recon.cod_remittance.matched`. */
export interface CodRemittance {
  remittance_id: string;
  courier: string;
  remitted_on: string;
  utr?: string;
  net_paise: number;
  cod_fee_paise: number;
  gst_on_fee: GstSplit;
  orders: OrderAmount[];
}

/** `recon.courier_invoice.matched`. */
export interface CourierInvoice {
  courier_invoice_id: string;
  invoice_no: string;
  invoice_date: string;
  courier: string;
  /** Books vendor id of the courier, when Recon knows it. */
  vendor_id?: string;
  /** Freight accrued at pickup per AWB, reversed here. */
  shipments: Array<{ awb: string; accrued_paise: number }>;
  accrued_total_paise: number;
  /** Freight accepted (taxable). */
  accepted_paise: number;
  /** Freight disputed (taxable), held as Freight dispute receivable. */
  disputed_paise: number;
  gst: GstSplit;
  /** Invoice total = accepted + disputed + GST. */
  total_paise: number;
}

/** `recon.recovery.realised`. */
export interface RecoveryRealised {
  recovery_id: string;
  case_id: string;
  realised_on: string;
  amount_paise: number;
  /** `bank`: money arrived; `settlement`: the platform will pay it in a settlement. */
  received_via: 'bank' | 'settlement';
  platform?: string;
  /** Memo recoveries (tracked only) post nothing. */
  memo?: boolean;
  /** Account of the original loss (system key) when recoveries reduce the expense. */
  expense_key?: string;
}

/** `recon.variance.accepted`: a difference written off against a control account. */
export interface VarianceAccepted {
  variance_id: string;
  accepted_on: string;
  reason_code: string;
  /** Signed: positive is a loss (the control is reduced). */
  amount_paise: number;
  against: 'marketplace' | 'gateway' | 'cod' | 'courier';
  platform?: string;
  gateway?: string;
  courier?: string;
  order_id?: string;
}

// ---------------- sample events (tests, simulation, the contract doc) ----------------

const ENTITY = '00000000-0000-4000-8000-0000000000e1';
let counter = 0;
function sample<T extends object>(type: string, occurredAt: string, data: T): EventEnvelope {
  counter += 1;
  return {
    id: `00000000-0000-4000-9000-${String(counter).padStart(12, '0')}`,
    type,
    entity_id: ENTITY,
    occurred_at: occurredAt,
    data: data as unknown as Record<string, unknown>,
  };
}

const intraLines: SaleLine[] = [
  {
    sku: 'SERUM-30',
    description: 'Vitamin C serum 30 ml',
    hsn: '33049990',
    quantity: 2,
    unit_price_paise: 50000,
    discount_paise: 10000,
    taxable_paise: 90000,
    rate_bp: 1800,
    cgst_paise: 8100,
    sgst_paise: 8100,
    igst_paise: 0,
  },
  {
    description: 'Shipping',
    hsn: '996812',
    quantity: 1,
    unit_price_paise: 5000,
    taxable_paise: 5000,
    rate_bp: 1800,
    cgst_paise: 450,
    sgst_paise: 450,
    igst_paise: 0,
    is_shipping: true,
  },
];
/** 900 + 50 + 81 + 81 + 4.50 + 4.50 = 1,121.00 */
const intraTotals: SaleTotals = {
  goods_taxable_paise: 90000,
  shipping_taxable_paise: 5000,
  cgst_paise: 8550,
  sgst_paise: 8550,
  igst_paise: 0,
  cess_paise: 0,
  round_off_paise: 0,
  total_paise: 112100,
};
const interLines: SaleLine[] = [
  {
    sku: 'SERUM-30',
    description: 'Vitamin C serum 30 ml',
    hsn: '33049990',
    quantity: 3,
    unit_price_paise: 49950,
    taxable_paise: 149850,
    rate_bp: 1800,
    cgst_paise: 0,
    sgst_paise: 0,
    igst_paise: 26973,
  },
];
/** 1,498.50 + 269.73 = 1,768.23, rounded to 1,768.00 */
const interTotals: SaleTotals = {
  goods_taxable_paise: 149850,
  shipping_taxable_paise: 0,
  cgst_paise: 0,
  sgst_paise: 0,
  igst_paise: 26973,
  cess_paise: 0,
  round_off_paise: -23,
  total_paise: 176800,
};

function invoiced(mode: PaymentMode, extra: Partial<OrderInvoiced>): OrderInvoiced {
  const marketplace = mode === 'marketplace';
  return {
    order_id: `ORD-${mode.toUpperCase()}-1001`,
    invoice_id: `oms-inv-${mode}-1001`,
    invoice_no: `WEB/26-27/${mode === 'cod' ? '0002' : '0001'}`,
    invoice_date: '2026-11-03',
    channel: marketplace ? 'marketplace' : 'website',
    platform: marketplace ? 'amazon' : 'website',
    payment_mode: mode,
    seller_gstin: '27AAACB1234C1Z5',
    place_of_supply: marketplace ? '29' : '27',
    buyer: {
      name: marketplace ? 'Amazon buyer' : 'Priya Shah',
      state_code: marketplace ? '29' : '27',
    },
    lines: marketplace ? interLines : intraLines,
    totals: marketplace ? interTotals : intraTotals,
    ...extra,
  };
}

function reversal(
  mode: PaymentMode,
  extra: Partial<RtoDelivered> = {},
): SaleReversal & Partial<RtoDelivered> {
  const marketplace = mode === 'marketplace';
  return {
    order_id: `ORD-${mode.toUpperCase()}-1001`,
    invoice_id: `oms-inv-${mode}-1001`,
    reversal_id: `rev-${mode}-1`,
    reversal_date: '2026-11-09',
    channel: marketplace ? 'marketplace' : 'website',
    platform: marketplace ? 'amazon' : 'website',
    payment_mode: mode,
    ...(mode === 'prepaid' ? { gateway: 'razorpay' } : {}),
    ...(mode === 'cod' ? { courier: 'delhivery' } : {}),
    lines: marketplace ? interLines : intraLines,
    totals: marketplace ? interTotals : intraTotals,
    ...extra,
  };
}

/** One sample per default rule key; `settings` is what the rule's conditions expect. */
export interface RuleSample {
  event: EventEnvelope;
  settings?: Record<string, unknown>;
}

const delivery = { revenue_recognition: 'delivery' };
const expense = { recovery_posting: 'reverse_expense' };

export const SAMPLES: Record<string, RuleSample> = {
  'order-invoiced:prepaid': {
    event: sample(
      'oms.order.invoiced',
      '2026-11-03T10:15:00+05:30',
      invoiced('prepaid', { gateway: 'razorpay' }),
    ),
  },
  'order-invoiced:cod': {
    event: sample(
      'oms.order.invoiced',
      '2026-11-03T11:00:00+05:30',
      invoiced('cod', { courier: 'delhivery' }),
    ),
  },
  'order-invoiced:marketplace': {
    event: sample(
      'oms.order.invoiced',
      '2026-11-03T12:00:00+05:30',
      invoiced('marketplace', { invoice_no: 'AMZ-IN-88213' }),
    ),
  },
  'order-invoiced:prepaid:deferred': {
    event: sample(
      'oms.order.invoiced',
      '2026-11-03T10:15:00+05:30',
      invoiced('prepaid', { gateway: 'razorpay' }),
    ),
    settings: delivery,
  },
  'order-invoiced:cod:deferred': {
    event: sample(
      'oms.order.invoiced',
      '2026-11-03T11:00:00+05:30',
      invoiced('cod', { courier: 'delhivery' }),
    ),
    settings: delivery,
  },
  'shipment-delivered:deferred': {
    event: sample('oms.shipment.delivered', '2026-11-06T16:00:00+05:30', {
      order_id: 'ORD-COD-1001',
      invoice_id: 'oms-inv-cod-1001',
      delivered_on: '2026-11-06',
      channel: 'website',
      payment_mode: 'cod',
      totals: { goods_taxable_paise: 90000, shipping_taxable_paise: 5000 },
    } satisfies ShipmentDelivered),
    settings: delivery,
  },
  'shipment-delivered:at-dispatch': {
    event: sample('oms.shipment.delivered', '2026-11-06T16:00:00+05:30', {
      order_id: 'ORD-PREPAID-1001',
      invoice_id: 'oms-inv-prepaid-1001',
      delivered_on: '2026-11-06',
      channel: 'website',
      payment_mode: 'prepaid',
      totals: { goods_taxable_paise: 90000, shipping_taxable_paise: 5000 },
    } satisfies ShipmentDelivered),
  },
  'shipment-picked-up': {
    event: sample('oms.shipment.picked_up', '2026-11-03T18:30:00+05:30', {
      shipment_id: 'shp-1',
      awb: 'DLV123456789',
      order_id: 'ORD-PREPAID-1001',
      courier: 'delhivery',
      picked_up_at: '2026-11-03T18:30:00+05:30',
      expected_freight_paise: 6500,
    } satisfies ShipmentPickedUp),
  },
  'order-cancelled:prepaid': {
    event: sample('oms.order.cancelled', '2026-11-04T09:00:00+05:30', reversal('prepaid')),
  },
  'order-cancelled:cod': {
    event: sample('oms.order.cancelled', '2026-11-04T09:00:00+05:30', reversal('cod')),
  },
  'order-cancelled:marketplace': {
    event: sample('oms.order.cancelled', '2026-11-04T09:00:00+05:30', reversal('marketplace')),
  },
  'order-cancelled:prepaid:deferred': {
    event: sample('oms.order.cancelled', '2026-11-04T09:00:00+05:30', reversal('prepaid')),
    settings: delivery,
  },
  'order-cancelled:cod:deferred': {
    event: sample('oms.order.cancelled', '2026-11-04T09:00:00+05:30', reversal('cod')),
    settings: delivery,
  },
  'rto-delivered:prepaid': {
    event: sample(
      'oms.shipment.rto_delivered',
      '2026-11-12T15:00:00+05:30',
      reversal('prepaid', {
        awb: 'DLV123456789',
        courier: 'delhivery',
        expected_rto_cost_paise: 6500,
      }),
    ),
  },
  'rto-delivered:cod': {
    event: sample(
      'oms.shipment.rto_delivered',
      '2026-11-12T15:00:00+05:30',
      reversal('cod', { awb: 'DLV555', courier: 'delhivery', expected_rto_cost_paise: 6500 }),
    ),
  },
  'rto-delivered:marketplace': {
    event: sample(
      'oms.shipment.rto_delivered',
      '2026-11-12T15:00:00+05:30',
      reversal('marketplace', {
        awb: 'ATS777',
        courier: 'amazon_shipping',
        expected_rto_cost_paise: 0,
      }),
    ),
  },
  'rto-delivered:prepaid:deferred': {
    event: sample(
      'oms.shipment.rto_delivered',
      '2026-11-12T15:00:00+05:30',
      reversal('prepaid', {
        awb: 'DLV123456789',
        courier: 'delhivery',
        expected_rto_cost_paise: 6500,
      }),
    ),
    settings: delivery,
  },
  'rto-delivered:cod:deferred': {
    event: sample(
      'oms.shipment.rto_delivered',
      '2026-11-12T15:00:00+05:30',
      reversal('cod', { awb: 'DLV555', courier: 'delhivery', expected_rto_cost_paise: 6500 }),
    ),
    settings: delivery,
  },
  'return-received:prepaid': {
    event: sample('wms.return.received', '2026-11-15T12:00:00+05:30', reversal('prepaid')),
  },
  'return-received:cod': {
    event: sample('wms.return.received', '2026-11-15T12:00:00+05:30', reversal('cod')),
  },
  'return-received:marketplace': {
    event: sample('wms.return.received', '2026-11-15T12:00:00+05:30', reversal('marketplace')),
  },
  'refund-executed:gateway': {
    event: sample('oms.refund.executed', '2026-11-16T10:00:00+05:30', {
      refund_id: 'rf-1',
      order_id: 'ORD-PREPAID-1001',
      refunded_on: '2026-11-16',
      amount_paise: 112100,
      via: 'gateway',
      gateway: 'razorpay',
    } satisfies RefundExecuted),
  },
  'refund-executed:bank': {
    event: sample('oms.refund.executed', '2026-11-16T10:00:00+05:30', {
      refund_id: 'rf-2',
      order_id: 'ORD-COD-1001',
      refunded_on: '2026-11-16',
      amount_paise: 112100,
      via: 'bank',
    } satisfies RefundExecuted),
  },
  'refund-executed:marketplace': {
    event: sample('oms.refund.executed', '2026-11-16T10:00:00+05:30', {
      refund_id: 'rf-3',
      order_id: 'ORD-MARKETPLACE-1001',
      refunded_on: '2026-11-16',
      amount_paise: 176800,
      via: 'marketplace',
    } satisfies RefundExecuted),
  },
  'package-packed': {
    event: sample('wms.package.packed', '2026-11-03T17:00:00+05:30', {
      package_id: 'pkg-1',
      order_id: 'ORD-PREPAID-1001',
      warehouse: 'bhiwandi',
      packed_at: '2026-11-03T17:00:00+05:30',
      cost_paise: 31000,
    } satisfies PackagePacked),
  },
  'return-graded:restock': {
    event: sample('wms.return.graded', '2026-11-16T12:00:00+05:30', {
      return_id: 'ret-1',
      order_id: 'ORD-PREPAID-1001',
      warehouse: 'bhiwandi',
      graded_at: '2026-11-16T12:00:00+05:30',
      grade: 'restock',
      cost_paise: 31000,
    } satisfies ReturnGraded),
  },
  'return-graded:scrap': {
    event: sample('wms.return.graded', '2026-11-16T12:00:00+05:30', {
      return_id: 'ret-2',
      order_id: 'ORD-COD-1001',
      warehouse: 'bhiwandi',
      graded_at: '2026-11-16T12:00:00+05:30',
      grade: 'scrap',
      cost_paise: 31000,
    } satisfies ReturnGraded),
  },
  'stock-adjusted:shrinkage': {
    event: sample('wms.stock.adjusted', '2026-11-20T09:00:00+05:30', {
      adjustment_id: 'adj-1',
      warehouse: 'bhiwandi',
      adjusted_at: '2026-11-20T09:00:00+05:30',
      reason: 'count',
      value_paise: -15500,
    } satisfies StockAdjusted),
  },
  'stock-adjusted:damage': {
    event: sample('wms.stock.adjusted', '2026-11-20T09:00:00+05:30', {
      adjustment_id: 'adj-2',
      warehouse: 'bhiwandi',
      adjusted_at: '2026-11-20T09:00:00+05:30',
      reason: 'damage',
      value_paise: -31000,
    } satisfies StockAdjusted),
  },
  'transfer-dispatched': {
    event: sample('wms.transfer.dispatched', '2026-11-21T09:00:00+05:30', {
      transfer_id: 'trf-1',
      from_warehouse: 'bhiwandi',
      to_warehouse: 'gurgaon',
      moved_at: '2026-11-21T09:00:00+05:30',
      value_paise: 620000,
    } satisfies TransferMoved),
  },
  'transfer-received': {
    event: sample('wms.transfer.received', '2026-11-23T09:00:00+05:30', {
      transfer_id: 'trf-1',
      from_warehouse: 'bhiwandi',
      to_warehouse: 'gurgaon',
      moved_at: '2026-11-23T09:00:00+05:30',
      value_paise: 620000,
    } satisfies TransferMoved),
  },
  'settlement:marketplace': {
    event: sample('recon.settlement.matched', '2026-11-18T09:00:00+05:30', {
      kind: 'marketplace',
      settlement_id: 'AMZ-STL-4471',
      platform: 'amazon',
      payout_date: '2026-11-18',
      utr: 'UTIB0001234',
      // 1,768.00 - fees 254.00 - GST 45.72 - TCS 14.98 - TDS 1.50 + 0.20 true-up = 1,452.00
      net_payout_paise: 145200,
      fees: [
        { fee_type: 'commission', amount_paise: 17680 },
        { fee_type: 'fixed', amount_paise: 2500 },
        { fee_type: 'shipping', amount_paise: 5220 },
      ],
      gst_on_fees: { cgst_paise: 0, sgst_paise: 0, igst_paise: 4572 },
      tcs_paise: 1498,
      tds_paise: 150,
      trueup_paise: -20,
      orders: [{ order_id: 'ORD-MARKETPLACE-1001', amount_paise: 176800 }],
    } satisfies MarketplaceSettlement),
  },
  'settlement:gateway': {
    event: sample('recon.settlement.matched', '2026-11-05T09:00:00+05:30', {
      kind: 'gateway',
      settlement_id: 'setl_RZP_901',
      gateway: 'razorpay',
      payout_date: '2026-11-05',
      // 1,121.00 - MDR 22.42 - GST 4.04 = 1,094.54
      net_payout_paise: 109454,
      mdr_paise: 2242,
      gst_on_mdr: { cgst_paise: 0, sgst_paise: 0, igst_paise: 404 },
      orders: [{ order_id: 'ORD-PREPAID-1001', amount_paise: 112100 }],
    } satisfies GatewaySettlement),
  },
  'cod-remittance': {
    event: sample('recon.cod_remittance.matched', '2026-11-10T09:00:00+05:30', {
      remittance_id: 'DLV-REM-55',
      courier: 'delhivery',
      remitted_on: '2026-11-10',
      // 1,121.00 - fee 25.00 - GST 4.50 = 1,091.50
      net_paise: 109150,
      cod_fee_paise: 2500,
      gst_on_fee: { cgst_paise: 225, sgst_paise: 225, igst_paise: 0 },
      orders: [{ order_id: 'ORD-COD-1001', amount_paise: 112100 }],
    } satisfies CodRemittance),
  },
  'courier-invoice': {
    event: sample('recon.courier_invoice.matched', '2026-11-30T09:00:00+05:30', {
      courier_invoice_id: 'ci-1',
      invoice_no: 'DLV/INV/7781',
      invoice_date: '2026-11-30',
      courier: 'delhivery',
      shipments: [
        { awb: 'DLV123456789', accrued_paise: 6500 },
        { awb: 'DLV555', accrued_paise: 6500 },
      ],
      accrued_total_paise: 13000,
      accepted_paise: 12400,
      disputed_paise: 1000,
      gst: { cgst_paise: 1206, sgst_paise: 1206, igst_paise: 0 },
      total_paise: 15812,
    } satisfies CourierInvoice),
  },
  'recovery:bank': {
    event: sample('recon.recovery.realised', '2026-11-25T09:00:00+05:30', {
      recovery_id: 'rec-1',
      case_id: 'case-1',
      realised_on: '2026-11-25',
      amount_paise: 45000,
      received_via: 'bank',
    } satisfies RecoveryRealised),
  },
  'recovery:settlement': {
    event: sample('recon.recovery.realised', '2026-11-25T09:00:00+05:30', {
      recovery_id: 'rec-2',
      case_id: 'case-2',
      realised_on: '2026-11-25',
      amount_paise: 30000,
      received_via: 'settlement',
      platform: 'amazon',
    } satisfies RecoveryRealised),
  },
  'recovery:bank:expense': {
    event: sample('recon.recovery.realised', '2026-11-25T09:00:00+05:30', {
      recovery_id: 'rec-3',
      case_id: 'case-3',
      realised_on: '2026-11-25',
      amount_paise: 45000,
      received_via: 'bank',
      expense_key: 'freight_expense',
    } satisfies RecoveryRealised),
    settings: expense,
  },
  'recovery:settlement:expense': {
    event: sample('recon.recovery.realised', '2026-11-25T09:00:00+05:30', {
      recovery_id: 'rec-4',
      case_id: 'case-4',
      realised_on: '2026-11-25',
      amount_paise: 30000,
      received_via: 'settlement',
      platform: 'amazon',
      expense_key: 'marketplace_fee',
    } satisfies RecoveryRealised),
    settings: expense,
  },
  'recovery:memo': {
    event: sample('recon.recovery.realised', '2026-11-25T09:00:00+05:30', {
      recovery_id: 'rec-5',
      case_id: 'case-5',
      realised_on: '2026-11-25',
      amount_paise: 12000,
      received_via: 'settlement',
      platform: 'flipkart',
      memo: true,
    } satisfies RecoveryRealised),
  },
  'variance:marketplace': {
    event: sample('recon.variance.accepted', '2026-11-28T09:00:00+05:30', {
      variance_id: 'var-1',
      accepted_on: '2026-11-28',
      reason_code: 'weight_dispute_lost',
      amount_paise: 1800,
      against: 'marketplace',
      platform: 'amazon',
      order_id: 'ORD-MARKETPLACE-1001',
    } satisfies VarianceAccepted),
  },
  'variance:gateway': {
    event: sample('recon.variance.accepted', '2026-11-28T09:00:00+05:30', {
      variance_id: 'var-2',
      accepted_on: '2026-11-28',
      reason_code: 'mdr_rate_diff',
      amount_paise: 300,
      against: 'gateway',
      gateway: 'razorpay',
      order_id: 'ORD-PREPAID-1001',
    } satisfies VarianceAccepted),
  },
  'variance:cod': {
    event: sample('recon.variance.accepted', '2026-11-28T09:00:00+05:30', {
      variance_id: 'var-3',
      accepted_on: '2026-11-28',
      reason_code: 'short_remittance',
      amount_paise: 500,
      against: 'cod',
      courier: 'delhivery',
      order_id: 'ORD-COD-1001',
    } satisfies VarianceAccepted),
  },
  'variance:courier': {
    event: sample('recon.variance.accepted', '2026-11-28T09:00:00+05:30', {
      variance_id: 'var-4',
      accepted_on: '2026-11-28',
      reason_code: 'dispute_lost',
      amount_paise: 1000,
      against: 'courier',
      courier: 'delhivery',
    } satisfies VarianceAccepted),
  },
};
