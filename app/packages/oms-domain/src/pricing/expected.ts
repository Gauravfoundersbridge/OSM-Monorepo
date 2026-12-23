import { prorateByWeight } from '../tax/gst';

/**
 * Expected values at order time (Build Spec 1 §10 table, §9 `order_lines.expected_*`).
 * Order-level costs (shipping, packaging, gateway fee, return cost) are spread over lines by
 * line net value; per-line costs (platform fee, COGS, tax) are computed per line. Margin per line
 * = net price − every expected cost. Pure: the service collects the inputs (rate quote, box
 * preset, fee rules, SKU cost) and stores the result with `ruleVersion`.
 */

export const EXPECTED_RULE_VERSION = 'ev-v1';

export type PaymentMethod = 'cod' | 'upi' | 'card' | 'wallet' | 'netbanking' | 'emi';

export interface FeeRule {
  /** Category the rule applies to; null = every category. */
  category: string | null;
  /** Price band (per unit, paise) the rule applies to; max null = no upper bound. */
  minPricePaise: number;
  maxPricePaise: number | null;
  commissionPercent: number;
  fixedFeePaise: number;
}

export interface ExpectedLineInput {
  lineId: string;
  lineNo: number;
  sku: string;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  taxPaise: number;
  category: string | null;
  /** SKU default cost per unit (WMS FIFO cost later). */
  unitCostPaise: number;
}

export interface ExpectedInput {
  lines: ExpectedLineInput[];
  paymentMethod: PaymentMethod;
  /** Website / manual orders pay no platform fee. */
  isMarketplace: boolean;
  feeRules: FeeRule[];
  gatewayMdrPercent: Partial<Record<PaymentMethod, number>>;
  gstOnFeesPercent: number;
  /** Freight + COD fee + fuel from the rate card, or 0 when no courier is serviceable. */
  shippingPaise: number;
  packagingPaise: number;
  returnProbabilityPercent: number;
  /** Reverse freight + handling, the cost of one return. */
  returnCostPerOrderPaise: number;
}

export interface ExpectedLine {
  lineId: string;
  lineNo: number;
  sku: string;
  platformFeePaise: number;
  gatewayFeePaise: number;
  shippingPaise: number;
  packagingPaise: number;
  returnCostPaise: number;
  taxPaise: number;
  cogsPaise: number;
  marginPaise: number;
}

export type ExpectedTotals = Omit<ExpectedLine, 'lineId' | 'lineNo' | 'sku'>;

export interface ExpectedResult {
  ruleVersion: string;
  netPricePaise: number;
  lines: ExpectedLine[];
  totals: ExpectedTotals;
}

const pct = (paise: number, percent: number) => Math.round((paise * percent) / 100);
const withGst = (fee: number, gst: number) => fee + pct(fee, gst);

/** The most specific matching rule: category match beats a catch-all; first in the list wins. */
export function pickFeeRule(
  rules: FeeRule[],
  category: string | null,
  unitPricePaise: number,
): FeeRule | null {
  const inBand = (r: FeeRule) =>
    unitPricePaise >= r.minPricePaise &&
    (r.maxPricePaise === null || unitPricePaise <= r.maxPricePaise);
  return (
    rules.find((r) => r.category !== null && r.category === category && inBand(r)) ??
    rules.find((r) => r.category === null && inBand(r)) ??
    null
  );
}

export function computeExpectedValues(input: ExpectedInput): ExpectedResult {
  const nets = input.lines.map((l) => Math.max(0, l.qty * l.unitPricePaise - l.discountPaise));
  const orderNet = nets.reduce((s, n) => s + n, 0);

  const gatewayRate =
    input.paymentMethod === 'cod' ? 0 : (input.gatewayMdrPercent[input.paymentMethod] ?? 0);
  const gatewayFee = withGst(
    pct(orderNet + input.lines.reduce((s, l) => s + l.taxPaise, 0), gatewayRate),
    input.gstOnFeesPercent,
  );
  const returnCost = pct(input.returnCostPerOrderPaise, input.returnProbabilityPercent);

  const shipping = prorateByWeight(input.shippingPaise, nets);
  const packaging = prorateByWeight(input.packagingPaise, nets);
  const gateway = prorateByWeight(gatewayFee, nets);
  const returns = prorateByWeight(returnCost, nets);

  const lines = input.lines.map((l, i): ExpectedLine => {
    let platformFee = 0;
    if (input.isMarketplace) {
      const rule = pickFeeRule(input.feeRules, l.category, l.unitPricePaise);
      if (rule)
        platformFee = withGst(
          pct(nets[i], rule.commissionPercent) + rule.fixedFeePaise * l.qty,
          input.gstOnFeesPercent,
        );
    }
    const cogs = l.unitCostPaise * l.qty;
    const margin =
      nets[i] - platformFee - gateway[i] - shipping[i] - packaging[i] - returns[i] - cogs;
    return {
      lineId: l.lineId,
      lineNo: l.lineNo,
      sku: l.sku,
      platformFeePaise: platformFee,
      gatewayFeePaise: gateway[i],
      shippingPaise: shipping[i],
      packagingPaise: packaging[i],
      returnCostPaise: returns[i],
      taxPaise: l.taxPaise,
      cogsPaise: cogs,
      marginPaise: margin,
    };
  });

  const sum = (k: keyof ExpectedTotals) => lines.reduce((s, l) => s + l[k], 0);
  return {
    ruleVersion: EXPECTED_RULE_VERSION,
    netPricePaise: orderNet,
    lines,
    totals: {
      platformFeePaise: sum('platformFeePaise'),
      gatewayFeePaise: sum('gatewayFeePaise'),
      shippingPaise: sum('shippingPaise'),
      packagingPaise: sum('packagingPaise'),
      returnCostPaise: sum('returnCostPaise'),
      taxPaise: sum('taxPaise'),
      cogsPaise: sum('cogsPaise'),
      marginPaise: sum('marginPaise'),
    },
  };
}
