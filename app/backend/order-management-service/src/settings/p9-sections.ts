import 'reflect-metadata';
import {
  DEFAULT_RISK_BANDS,
  DEFAULT_RISK_RULES,
  DEFAULT_TIER_RTO_PERCENT,
  PincodeTier,
  RiskBands,
  RiskRules,
} from '@oms/oms-domain';
import {
  CANCEL_REASON_LABELS,
  CANCEL_REASONS,
  HOLD_REASON_LABELS,
  HOLD_REASONS,
} from '../orders/dto/create-order.dto';

/**
 * Phase 9 settings sections (Build Spec 1 §8.8; design note 10): confirmation and risk, holds,
 * cancellation, invoicing, packaging, pricing (expected values), notifications. Validated by
 * `validateSection` against the shape of the defaults, so a new field needs only a default.
 */

export interface ConfirmationAndRiskSettings {
  autoConfirmPrepaid: boolean;
  /** COD orders below this auto-confirm when low risk; 0 = never. */
  autoConfirmCodBelowPaise: number;
  codLimitPerOrderPaise: number;
  codLimitByPincodeTierPaise: Record<PincodeTier, number>;
  riskEnabled: boolean;
  rules: RiskRules;
  bands: RiskBands;
  mediumTimeoutHours: number;
  mediumTimeoutAction: 'confirm' | 'cancel';
  /** null = never auto-cancel high-risk orders. */
  highAutoCancelAfterHours: number | null;
  /** RTO % used when a pincode has too little history. */
  pincodeTierRtoDefaults: Record<PincodeTier, number>;
}

export type AutoRelease = 'none' | 'on_payment' | 'on_stock' | 'on_address_fix';

export interface HoldsSettings {
  autoHoldOnStockShort: boolean;
  autoHoldOnInvalidAddress: boolean;
  autoHoldOnPaymentPending: boolean;
  /** High risk band → hold `risk_high` instead of the call desk. */
  autoHoldOnFraudFlag: boolean;
  reasons: { code: string; label: string; autoRelease: AutoRelease }[];
}

export interface CancellationSettings {
  customerSelfCancelWindowHours: number;
  /** null = off. */
  autoCancelUnconfirmedCodAfterHours: number | null;
  reasons: { code: string; label: string }[];
}

export interface InvoicingSettings {
  invoiceAt: 'dispatch' | 'confirmation';
  declaredValueRule: 'invoice_total' | 'taxable';
  b2cHighValueInterStatePaise: number;
  entityName: string;
  terms: string;
  signatory: string;
  /** e-way bill needed above this consignment value (Books owns it; read-only mirror). */
  ewayBillThresholdPaise: number;
  /** The entity is e-invoice applicable (Books owns it; read-only mirror). */
  einvoiceApplicable: boolean;
}

export interface PackagingSettings {
  defaultBoxPresetId: string | null;
  volumetricDivisor: number;
}

export interface PricingSettings {
  gatewayMdrPercent: { upi: number; card: number; wallet: number; netbanking: number; emi: number };
  gstOnFeesPercent: number;
  returnProbabilityPercent: { default: number; byChannel: Record<string, number> };
  returnHandlingPaise: number;
}

export type NotificationChannels = { whatsapp: boolean; email: boolean; sms: boolean };

export interface NotificationsSettings {
  confirmation: NotificationChannels;
  shipped: NotificationChannels;
  outForDelivery: NotificationChannels;
  delivered: NotificationChannels;
  ndr: NotificationChannels;
  rto: NotificationChannels;
}

export const DEFAULT_CONFIRMATION_AND_RISK: ConfirmationAndRiskSettings = {
  autoConfirmPrepaid: true,
  autoConfirmCodBelowPaise: 200_000,
  codLimitPerOrderPaise: 5_000_000,
  codLimitByPincodeTierPaise: { metro: 5_000_000, tier2: 2_500_000, rest: 1_500_000 },
  riskEnabled: true,
  rules: DEFAULT_RISK_RULES,
  bands: DEFAULT_RISK_BANDS,
  mediumTimeoutHours: 24,
  mediumTimeoutAction: 'confirm',
  highAutoCancelAfterHours: null,
  pincodeTierRtoDefaults: DEFAULT_TIER_RTO_PERCENT,
};

const AUTO_RELEASE: Partial<Record<string, AutoRelease>> = {
  stock_short: 'on_stock',
  stock_issue: 'on_stock',
  payment_pending: 'on_payment',
  address_unverified: 'on_address_fix',
};

export const DEFAULT_HOLDS: HoldsSettings = {
  autoHoldOnStockShort: true,
  autoHoldOnInvalidAddress: true,
  autoHoldOnPaymentPending: true,
  autoHoldOnFraudFlag: false,
  reasons: HOLD_REASONS.map((code) => ({
    code,
    label: HOLD_REASON_LABELS[code],
    autoRelease: AUTO_RELEASE[code] ?? 'none',
  })),
};

export const DEFAULT_CANCELLATION: CancellationSettings = {
  customerSelfCancelWindowHours: 2,
  autoCancelUnconfirmedCodAfterHours: null,
  reasons: CANCEL_REASONS.map((code) => ({ code, label: CANCEL_REASON_LABELS[code] })),
};

export const DEFAULT_INVOICING: InvoicingSettings = {
  invoiceAt: 'dispatch',
  declaredValueRule: 'invoice_total',
  b2cHighValueInterStatePaise: 5_000_000,
  entityName: '',
  terms: 'Goods once sold are subject to the return policy of the seller.',
  signatory: 'Authorised Signatory',
  ewayBillThresholdPaise: 5_000_000,
  einvoiceApplicable: false,
};

export const DEFAULT_PACKAGING: PackagingSettings = {
  defaultBoxPresetId: null,
  volumetricDivisor: 5000,
};

export const DEFAULT_PRICING: PricingSettings = {
  gatewayMdrPercent: { upi: 0, card: 2, wallet: 2, netbanking: 1.8, emi: 3 },
  gstOnFeesPercent: 18,
  returnProbabilityPercent: { default: 5, byChannel: {} },
  returnHandlingPaise: 3_000,
};

const on = (email = true): NotificationChannels => ({ whatsapp: false, email, sms: false });

export const DEFAULT_NOTIFICATIONS: NotificationsSettings = {
  confirmation: { whatsapp: true, email: false, sms: false },
  shipped: on(),
  outForDelivery: on(),
  delivered: on(),
  ndr: on(),
  rto: on(),
};

/** Keys whose value may be null (or a number) even though the default differs. */
const NULLABLE = new Set([
  'highAutoCancelAfterHours',
  'autoCancelUnconfirmedCodAfterHours',
  'defaultBoxPresetId',
]);
/** Records with free keys (channel → number). */
const FREE_RECORDS = new Set(['byChannel']);
const ENUMS: Record<string, readonly string[]> = {
  mediumTimeoutAction: ['confirm', 'cancel'],
  invoiceAt: ['dispatch', 'confirmation'],
  declaredValueRule: ['invoice_total', 'taxable'],
  autoRelease: ['none', 'on_payment', 'on_stock', 'on_address_fix'],
};
/** Read-only mirrors of Books settings. */
const READ_ONLY = new Set(['ewayBillThresholdPaise', 'einvoiceApplicable']);

/**
 * Checks `value` against the shape of `shape` (the default). Returns error messages; empty = ok.
 * Numbers must be finite and ≥ 0; percents ≤ 100; weights ≤ 100; arrays of objects must have the
 * same keys as the first default element, with unique `code`s.
 */
export function validateSection(value: unknown, shape: unknown, path = ''): string[] {
  const key = path.split('.').pop() ?? '';
  if (READ_ONLY.has(key)) return [`${path} is set in Accounting and cannot be changed here.`];
  if (value === null) return NULLABLE.has(key) ? [] : [`${path} cannot be empty.`];
  if (NULLABLE.has(key) && shape === null) {
    if (key === 'defaultBoxPresetId')
      return typeof value === 'string' ? [] : [`${path} must be a box preset id or null.`];
    return checkNumber(value, path);
  }
  if (ENUMS[key])
    return ENUMS[key].includes(value as string)
      ? []
      : [`${path} must be one of ${ENUMS[key].join(', ')}.`];
  if (typeof shape === 'boolean')
    return typeof value === 'boolean' ? [] : [`${path} must be true or false.`];
  if (typeof shape === 'number') return checkNumber(value, path);
  if (typeof shape === 'string')
    return typeof value === 'string' && value.length <= 2000 ? [] : [`${path} must be text.`];
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) return [`${path} must be a list.`];
    if (value.length > 100) return [`${path} has too many entries.`];
    const item = shape[0];
    const errors = value.flatMap((v, i) => validateSection(v, item, `${path}[${i}]`));
    const codes = value.map((v) => (v as { code?: string })?.code).filter(Boolean);
    if (new Set(codes).size !== codes.length) errors.push(`${path} has duplicate codes.`);
    return errors;
  }
  if (shape && typeof shape === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return [`${path || 'body'} must be an object.`];
    if (FREE_RECORDS.has(key))
      return Object.entries(value).flatMap(([k, v]) => checkNumber(v, `${path}.${k}`));
    const errors: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      if (!(k in (shape as object))) {
        errors.push(`${path ? `${path}.` : ''}${k} is not a setting.`);
        continue;
      }
      errors.push(
        ...validateSection(v, (shape as Record<string, unknown>)[k], path ? `${path}.${k}` : k),
      );
    }
    return errors;
  }
  return [];
}

function checkNumber(value: unknown, path: string): string[] {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    return [`${path} must be a number of 0 or more.`];
  if (/percent|Percent/.test(path) && value > 100) return [`${path} must be at most 100.`];
  if (/\.weight$/.test(path) && value > 100) return [`${path} must be at most 100.`];
  if (/threshold$/.test(path) && value > 1) return [`${path} must be between 0 and 1.`];
  return [];
}

/** Deep merge: nested plain objects merge, arrays and primitives replace. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return (patch ?? base) as T;
  if (!base || typeof base !== 'object' || Array.isArray(base)) return patch as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(out[k], v);
  return out as T;
}
