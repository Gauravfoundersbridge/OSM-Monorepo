import { describePincode, isSpecialRegionState, UNKNOWN_STATE } from '../shipping/pincode';

/**
 * Order risk scoring (Build Spec 1 §10 "Risk scoring", §8.8 Confirmation and risk; ClickPost COD
 * verification). Score 0–100 is the sum of the weights of the rules that fire, capped at 100.
 * Bands: below `bands.medium` → low (auto-confirm), below `bands.high` → medium (WhatsApp confirm),
 * else high (desk call). Pure and deterministic: every input comes in `RiskFeatures`, so the
 * evaluation can be stored as-is (`risk_evaluations.features`) and replayed by the later model.
 */

export const RISK_RULE_VERSION = 'risk-v1';

export type RiskBand = 'low' | 'medium' | 'high';

export type RiskRuleCode =
  | 'codHighValue'
  | 'pincodeRtoRate'
  | 'newCustomerCod'
  | 'addressQuality'
  | 'phoneInvalid'
  | 'repeatRto'
  | 'duplicateOrder'
  | 'stateMismatchHighValue';

interface RuleBase {
  enabled: boolean;
  weight: number;
}

export interface RiskRules {
  codHighValue: RuleBase & { thresholdPaise: number };
  pincodeRtoRate: RuleBase & { thresholdPercent: number };
  newCustomerCod: RuleBase;
  addressQuality: RuleBase & { threshold: number };
  phoneInvalid: RuleBase;
  repeatRto: RuleBase & { count: number; days: number };
  duplicateOrder: RuleBase & { hours: number };
  stateMismatchHighValue: RuleBase & { thresholdPaise: number };
}

export interface RiskBands {
  medium: number;
  high: number;
}

export const DEFAULT_RISK_RULES: RiskRules = {
  codHighValue: { enabled: true, weight: 20, thresholdPaise: 300_000 },
  pincodeRtoRate: { enabled: true, weight: 20, thresholdPercent: 25 },
  newCustomerCod: { enabled: true, weight: 15 },
  addressQuality: { enabled: true, weight: 15, threshold: 0.6 },
  phoneInvalid: { enabled: true, weight: 25 },
  repeatRto: { enabled: true, weight: 25, count: 2, days: 90 },
  duplicateOrder: { enabled: true, weight: 15, hours: 24 },
  stateMismatchHighValue: { enabled: true, weight: 10, thresholdPaise: 500_000 },
};

export const DEFAULT_RISK_BANDS: RiskBands = { medium: 40, high: 70 };

/** Everything the rules look at, gathered by the service before scoring. */
export interface RiskFeatures {
  paymentMode: 'prepaid' | 'cod';
  orderValuePaise: number;
  /** Own RTO rate for the destination pincode, or the tier default, in percent. */
  pincodeRtoRatePercent: number;
  pincodeRtoSource: 'history' | 'tier_default';
  /** Delivered orders the customer had before this one. */
  customerDeliveredOrders: number;
  /** RTOs for the customer in the repeat-RTO window. */
  customerRecentRtos: number;
  /** 0–1, from `addressQuality`. */
  addressQuality: number;
  phoneValid: boolean;
  phoneBlocklisted: boolean;
  /** Same phone and same SKUs in the duplicate window. */
  duplicateOrders: number;
  billingState: string | null;
  shippingState: string | null;
}

export interface RiskRuleHit {
  code: RiskRuleCode;
  label: string;
  weight: number;
  detail: string;
}

export interface RiskResult {
  score: number;
  band: RiskBand;
  rulesFired: RiskRuleHit[];
  ruleVersion: string;
}

const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

const sameState = (a: string | null, b: string | null) =>
  !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase();

export function bandFor(score: number, bands: RiskBands = DEFAULT_RISK_BANDS): RiskBand {
  if (score >= bands.high) return 'high';
  if (score >= bands.medium) return 'medium';
  return 'low';
}

/** Scores one order. Rules switched off, or with weight ≤ 0, never fire. */
export function scoreRisk(
  f: RiskFeatures,
  rules: RiskRules = DEFAULT_RISK_RULES,
  bands: RiskBands = DEFAULT_RISK_BANDS,
): RiskResult {
  const hits: RiskRuleHit[] = [];
  const cod = f.paymentMode === 'cod';
  const fire = (code: RiskRuleCode, label: string, detail: string) => {
    const rule = rules[code];
    if (rule?.enabled && rule.weight > 0) hits.push({ code, label, weight: rule.weight, detail });
  };

  if (cod && f.orderValuePaise > rules.codHighValue.thresholdPaise)
    fire(
      'codHighValue',
      'High-value COD',
      `COD ${rupees(f.orderValuePaise)} above ${rupees(rules.codHighValue.thresholdPaise)}`,
    );
  if (f.pincodeRtoRatePercent > rules.pincodeRtoRate.thresholdPercent)
    fire(
      'pincodeRtoRate',
      'High-RTO pincode',
      `Pincode RTO rate ${f.pincodeRtoRatePercent.toFixed(1)}% (${f.pincodeRtoSource === 'history' ? 'own history' : 'tier default'}) above ${rules.pincodeRtoRate.thresholdPercent}%`,
    );
  if (cod && f.customerDeliveredOrders === 0)
    fire('newCustomerCod', 'New customer on COD', 'No delivered order before');
  if (f.addressQuality < rules.addressQuality.threshold)
    fire(
      'addressQuality',
      'Weak address',
      `Address quality ${f.addressQuality.toFixed(2)} below ${rules.addressQuality.threshold}`,
    );
  if (!f.phoneValid || f.phoneBlocklisted)
    fire(
      'phoneInvalid',
      f.phoneBlocklisted ? 'Blocklisted phone' : 'Invalid phone',
      f.phoneBlocklisted ? 'Phone is on the blocklist' : 'Phone is not a valid Indian mobile',
    );
  if (f.customerRecentRtos >= rules.repeatRto.count)
    fire(
      'repeatRto',
      'Repeat RTO customer',
      `${f.customerRecentRtos} RTOs in ${rules.repeatRto.days} days`,
    );
  if (f.duplicateOrders > 0)
    fire(
      'duplicateOrder',
      'Possible duplicate',
      `${f.duplicateOrders} order(s) with the same phone and items in ${rules.duplicateOrder.hours} h`,
    );
  if (
    f.orderValuePaise > rules.stateMismatchHighValue.thresholdPaise &&
    !sameState(f.billingState, f.shippingState)
  )
    fire(
      'stateMismatchHighValue',
      'Billing and shipping state differ',
      `${f.billingState} vs ${f.shippingState} on ${rupees(f.orderValuePaise)}`,
    );

  const score = Math.min(
    100,
    hits.reduce((sum, h) => sum + h.weight, 0),
  );
  return { score, band: bandFor(score, bands), rulesFired: hits, ruleVersion: RISK_RULE_VERSION };
}

/** Indian mobile: 10 digits starting 6–9, optional +91 / 0 prefix; not all the same digit. */
export function isValidIndianMobile(phone: string | null | undefined): boolean {
  const digits = (phone ?? '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) return false;
  return !/^(\d)\1{9}$/.test(digits);
}

export interface AddressInput {
  line1?: string | null;
  line2?: string | null;
  landmark?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}

/** What the pincode master says about the address's pincode (null = pincode not in the master). */
export interface PincodeFacts {
  city: string | null;
  state: string | null;
}

/**
 * Address quality 0–1 (§10): penalties for missing house number, landmark-only address, pincode
 * not matching city / state in the pincode master (or not in it), and a line shorter than 15
 * characters. Starts at 1; never below 0.
 */
export function addressQuality(address: AddressInput, pincode: PincodeFacts | null): number {
  const line1 = (address.line1 ?? '').trim();
  const line2 = (address.line2 ?? '').trim();
  const street = `${line1} ${line2}`.trim();
  let score = 1;

  if (!/\d/.test(street)) score -= 0.25; // no house / flat number
  if (street.length < 15) score -= 0.25;
  if (/^(near|opp(osite)?|behind|beside|next to)\b/i.test(line1) && !/\d/.test(street))
    score -= 0.2; // landmark only
  if (!/^[1-9]\d{5}$/.test(address.pincode ?? '')) score -= 0.3;
  else if (!pincode) score -= 0.15;
  else {
    const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
    if (pincode.state && address.state && norm(pincode.state) !== norm(address.state)) score -= 0.2;
    if (
      pincode.city &&
      address.city &&
      !norm(pincode.city).includes(norm(address.city)) &&
      !norm(address.city).includes(norm(pincode.city))
    )
      score -= 0.1;
  }
  if (!(address.city ?? '').trim() || !(address.state ?? '').trim()) score -= 0.15;
  return Math.max(0, Math.round(score * 100) / 100);
}

export type PincodeTier = 'metro' | 'tier2' | 'rest';

export const DEFAULT_TIER_RTO_PERCENT: Record<PincodeTier, number> = {
  metro: 8,
  tier2: 15,
  rest: 22,
};

/** Own history wins when there are enough shipments; otherwise the tier default. */
export function pincodeRtoRate(
  history: { shipments: number; rtos: number },
  tier: PincodeTier,
  tierDefaults: Record<PincodeTier, number> = DEFAULT_TIER_RTO_PERCENT,
  minShipments = 20,
): { percent: number; source: 'history' | 'tier_default' } {
  if (history.shipments >= minShipments)
    return { percent: (history.rtos / history.shipments) * 100, source: 'history' };
  return { percent: tierDefaults[tier] ?? tierDefaults.rest, source: 'tier_default' };
}

/**
 * Pincode tier for the RTO default and the COD limit: metro cities (courier rate-card metros),
 * `rest` for special-region states (North East, J&K, islands), `tier2` for everything else.
 */
export function pincodeTier(
  pincode: string,
  known?: { city?: string; state?: string },
): PincodeTier {
  const d = describePincode(pincode, known ? { pincode, ...known } : undefined);
  if (d.isMetro) return 'metro';
  if (d.state === UNKNOWN_STATE || isSpecialRegionState(d.state) || d.region === 'north_east')
    return 'rest';
  return 'tier2';
}
