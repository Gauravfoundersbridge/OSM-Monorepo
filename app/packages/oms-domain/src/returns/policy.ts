/**
 * Return policy check and refund proposal (Build Spec 1 §7.2, §10 "Returns and refunds").
 * Pure: the caller loads the order, its lines and the brand's return settings.
 *
 * Refund for a line = value paid for the returned units
 *   (line total incl. tax × qty / qty ordered, less that share of the order-level discount,
 *   pro-rated by line value)
 * less the reverse shipping deduction (once per return, customer-side reasons only)
 * less the restocking fee (percent of the paid value), floored at 0, and the whole return never
 * above what is still refundable on the order.
 */

export const RETURN_REASONS = [
  'size',
  'damaged',
  'wrong_item',
  'not_as_described',
  'changed_mind',
  'quality',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  size: 'Size or fit',
  damaged: 'Damaged',
  wrong_item: 'Wrong item',
  not_as_described: 'Not as described',
  changed_mind: 'Changed mind',
  quality: 'Quality',
  other: 'Other',
};

/** Reasons where the customer, not the brand, caused the return: reverse shipping is deducted. */
export const CUSTOMER_SIDE_REASONS: readonly ReturnReason[] = ['size', 'changed_mind'];

export interface ReturnPolicySettings {
  returnWindowDays: number;
  /** Per-channel window override, e.g. `{ shopify: 15 }`. */
  windowByChannel?: Record<string, number>;
  nonReturnableSkus?: readonly string[];
  allowedReasons?: readonly ReturnReason[];
  reverseShippingDeductionPaise?: number;
  /** 0–100, may have decimals. */
  restockingFeePercent?: number;
}

export interface PolicyOrderLine {
  id: string;
  sku: string;
  qtyOrdered: number;
  qtyDelivered: number;
  /** Units already returned or in an open return. */
  qtyInReturns: number;
  lineTotalPaise: number;
  /** When the units of this line were delivered; null when not delivered. */
  deliveredAt: Date | null;
}

export interface PolicyOrder {
  channel: string;
  /** Order-level discount only (order discount minus the line discounts). */
  orderDiscountPaise: number;
  /** What is still refundable on the order (paid or collected, less earlier refunds). */
  refundableCapPaise: number;
  lines: readonly PolicyOrderLine[];
}

export interface ReturnRequestLine {
  orderLineId: string;
  qty: number;
}

export type LineRefusal =
  | 'unknown_line'
  | 'not_delivered'
  | 'qty_exceeds_returnable'
  | 'outside_window'
  | 'sku_not_returnable';

export interface PolicyLineResult {
  orderLineId: string;
  sku: string;
  qty: number;
  returnableQty: number;
  eligible: boolean;
  refusals: LineRefusal[];
  windowEndsAt: Date | null;
  paidPaise: number;
  restockingPaise: number;
  /** Refund for these units before the per-return deductions and the cap. */
  refundPaise: number;
}

export interface PolicyResult {
  eligible: boolean;
  reasonAllowed: boolean;
  windowDays: number;
  lines: PolicyLineResult[];
  proposal: {
    paidPaise: number;
    orderDiscountSharePaise: number;
    reverseShippingDeductionPaise: number;
    restockingPaise: number;
    cappedByPaise: number;
    refundPaise: number;
  };
}

export const LINE_REFUSAL_LABELS: Record<LineRefusal, string> = {
  unknown_line: 'This line is not on the order',
  not_delivered: 'Not delivered yet',
  qty_exceeds_returnable: 'More units than can still be returned',
  outside_window: 'Return window has ended',
  sku_not_returnable: 'This product cannot be returned',
};

const DAY_MS = 86_400_000;

export function windowDaysFor(settings: ReturnPolicySettings, channel: string): number {
  return settings.windowByChannel?.[channel] ?? settings.returnWindowDays;
}

/** Share of the order-level discount carried by one line, pro-rated by line value. */
export function orderDiscountShare(order: PolicyOrder, line: PolicyOrderLine): number {
  if (order.orderDiscountPaise <= 0) return 0;
  const total = order.lines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
  if (total <= 0) return 0;
  return Math.round((order.orderDiscountPaise * line.lineTotalPaise) / total);
}

export function checkReturnPolicy(
  order: PolicyOrder,
  request: readonly ReturnRequestLine[],
  reason: ReturnReason,
  settings: ReturnPolicySettings,
  now: Date,
): PolicyResult {
  const windowDays = windowDaysFor(settings, order.channel);
  const nonReturnable = new Set(settings.nonReturnableSkus ?? []);
  const reasonAllowed = !settings.allowedReasons || settings.allowedReasons.includes(reason);
  const restockPercent = Math.min(Math.max(settings.restockingFeePercent ?? 0, 0), 100);

  let paid = 0;
  let discountShare = 0;
  let restocking = 0;
  let lineRefunds = 0;

  const lines: PolicyLineResult[] = request.map((req) => {
    const line = order.lines.find((l) => l.id === req.orderLineId);
    if (!line) {
      return {
        orderLineId: req.orderLineId,
        sku: '',
        qty: req.qty,
        returnableQty: 0,
        eligible: false,
        refusals: ['unknown_line'],
        windowEndsAt: null,
        paidPaise: 0,
        restockingPaise: 0,
        refundPaise: 0,
      };
    }
    const refusals: LineRefusal[] = [];
    const returnableQty = Math.max(line.qtyDelivered - line.qtyInReturns, 0);
    if (line.qtyDelivered <= 0 || !line.deliveredAt) refusals.push('not_delivered');
    else if (req.qty > returnableQty) refusals.push('qty_exceeds_returnable');
    const windowEndsAt = line.deliveredAt
      ? new Date(line.deliveredAt.getTime() + windowDays * DAY_MS)
      : null;
    if (windowEndsAt && now.getTime() > windowEndsAt.getTime()) refusals.push('outside_window');
    if (nonReturnable.has(line.sku)) refusals.push('sku_not_returnable');

    const qty = Math.max(req.qty, 0);
    const share = line.qtyOrdered > 0 ? qty / line.qtyOrdered : 0;
    const lineValue = Math.round(line.lineTotalPaise * share);
    const lineDiscount = Math.round(orderDiscountShare(order, line) * share);
    const linePaid = Math.max(lineValue - lineDiscount, 0);
    const lineRestocking = Math.round((linePaid * Math.round(restockPercent * 100)) / 10000);
    const refund = Math.max(linePaid - lineRestocking, 0);

    paid += lineValue;
    discountShare += lineDiscount;
    restocking += lineRestocking;
    lineRefunds += refund;

    return {
      orderLineId: line.id,
      sku: line.sku,
      qty,
      returnableQty,
      eligible: refusals.length === 0,
      refusals,
      windowEndsAt,
      paidPaise: linePaid,
      restockingPaise: lineRestocking,
      refundPaise: refund,
    };
  });

  const reverseDeduction = CUSTOMER_SIDE_REASONS.includes(reason)
    ? Math.min(settings.reverseShippingDeductionPaise ?? 0, lineRefunds)
    : 0;
  const beforeCap = lineRefunds - reverseDeduction;
  const cap = Math.max(order.refundableCapPaise, 0);
  const refund = Math.min(beforeCap, cap);

  return {
    eligible: reasonAllowed && lines.length > 0 && lines.every((l) => l.eligible),
    reasonAllowed,
    windowDays,
    lines,
    proposal: {
      paidPaise: paid,
      orderDiscountSharePaise: discountShare,
      reverseShippingDeductionPaise: reverseDeduction,
      restockingPaise: restocking,
      cappedByPaise: beforeCap - refund,
      refundPaise: refund,
    },
  };
}
