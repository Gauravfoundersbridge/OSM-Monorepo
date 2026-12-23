/** Phase 9 order settings sections (Build Spec 1 §8.8; design note 10). Money in paise. */

export interface RuleToggle {
  enabled: boolean;
  weight: number;
}

export interface ConfirmationAndRiskSettings {
  autoConfirmPrepaid: boolean;
  autoConfirmCodBelowPaise: number;
  codLimitPerOrderPaise: number;
  codLimitByPincodeTierPaise: { metro: number; tier2: number; rest: number };
  riskEnabled: boolean;
  rules: {
    codHighValue: RuleToggle & { thresholdPaise: number };
    pincodeRtoRate: RuleToggle & { thresholdPercent: number };
    newCustomerCod: RuleToggle;
    addressQuality: RuleToggle & { threshold: number };
    phoneInvalid: RuleToggle;
    repeatRto: RuleToggle & { count: number; days: number };
    duplicateOrder: RuleToggle & { hours: number };
    stateMismatchHighValue: RuleToggle & { thresholdPaise: number };
  };
  bands: { medium: number; high: number };
  mediumTimeoutHours: number;
  mediumTimeoutAction: 'confirm' | 'cancel';
  highAutoCancelAfterHours: number | null;
  pincodeTierRtoDefaults: { metro: number; tier2: number; rest: number };
}

export type AutoRelease = 'none' | 'on_payment' | 'on_stock' | 'on_address_fix';

export interface HoldsSettings {
  autoHoldOnStockShort: boolean;
  autoHoldOnInvalidAddress: boolean;
  autoHoldOnPaymentPending: boolean;
  autoHoldOnFraudFlag: boolean;
  reasons: { code: string; label: string; autoRelease: AutoRelease }[];
}

export interface CancellationSettings {
  customerSelfCancelWindowHours: number;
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
  /** Read-only, owned by Books (returned by GET, rejected by PATCH). */
  ewayBillThresholdPaise?: number | null;
  einvoiceApplicable?: boolean | null;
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
export const NOTIFICATION_EVENTS = [
  'confirmation',
  'shipped',
  'outForDelivery',
  'delivered',
  'ndr',
  'rto',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];
export type NotificationsSettings = Record<NotificationEvent, NotificationChannels>;

export interface Phase9Sections {
  confirmationAndRisk: ConfirmationAndRiskSettings;
  holds: HoldsSettings;
  cancellation: CancellationSettings;
  invoicing: InvoicingSettings;
  packaging: PackagingSettings;
  pricing: PricingSettings;
  notifications: NotificationsSettings;
}

export interface BoxPreset {
  id: string;
  name: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  tareG: number;
  costPaise: number;
  isDefault: boolean;
}

/** Defaults the page shows when the backend has not stored a section yet (match design note 10). */
export const PHASE9_DEFAULTS: Phase9Sections = {
  confirmationAndRisk: {
    autoConfirmPrepaid: true,
    autoConfirmCodBelowPaise: 0,
    codLimitPerOrderPaise: 5_000_000,
    codLimitByPincodeTierPaise: { metro: 5_000_000, tier2: 3_000_000, rest: 2_000_000 },
    riskEnabled: true,
    rules: {
      codHighValue: { enabled: true, weight: 20, thresholdPaise: 300_000 },
      pincodeRtoRate: { enabled: true, weight: 20, thresholdPercent: 25 },
      newCustomerCod: { enabled: true, weight: 15 },
      addressQuality: { enabled: true, weight: 15, threshold: 0.6 },
      phoneInvalid: { enabled: true, weight: 25 },
      repeatRto: { enabled: true, weight: 25, count: 2, days: 90 },
      duplicateOrder: { enabled: true, weight: 15, hours: 24 },
      stateMismatchHighValue: { enabled: true, weight: 10, thresholdPaise: 1_000_000 },
    },
    bands: { medium: 40, high: 70 },
    mediumTimeoutHours: 24,
    mediumTimeoutAction: 'confirm',
    highAutoCancelAfterHours: null,
    pincodeTierRtoDefaults: { metro: 8, tier2: 15, rest: 22 },
  },
  holds: {
    autoHoldOnStockShort: true,
    autoHoldOnInvalidAddress: true,
    autoHoldOnPaymentPending: true,
    autoHoldOnFraudFlag: true,
    reasons: [],
  },
  cancellation: {
    customerSelfCancelWindowHours: 2,
    autoCancelUnconfirmedCodAfterHours: null,
    reasons: [],
  },
  invoicing: {
    invoiceAt: 'dispatch',
    declaredValueRule: 'invoice_total',
    b2cHighValueInterStatePaise: 5_000_000,
    entityName: '',
    terms: '',
    signatory: '',
  },
  packaging: { defaultBoxPresetId: null, volumetricDivisor: 5000 },
  pricing: {
    gatewayMdrPercent: { upi: 0, card: 2, wallet: 2, netbanking: 1.8, emi: 2 },
    gstOnFeesPercent: 18,
    returnProbabilityPercent: { default: 5, byChannel: {} },
    returnHandlingPaise: 5000,
  },
  notifications: {
    confirmation: { whatsapp: true, email: false, sms: false },
    shipped: { whatsapp: false, email: true, sms: false },
    outForDelivery: { whatsapp: false, email: true, sms: false },
    delivered: { whatsapp: false, email: true, sms: false },
    ndr: { whatsapp: false, email: true, sms: false },
    rto: { whatsapp: false, email: true, sms: false },
  },
};

export const RISK_RULE_LABELS: Record<keyof ConfirmationAndRiskSettings['rules'], string> = {
  codHighValue: 'COD and order value above a threshold',
  pincodeRtoRate: 'Pincode RTO rate above a threshold',
  newCustomerCod: 'New customer (no delivered order) paying COD',
  addressQuality: 'Address quality below a threshold',
  phoneInvalid: 'Phone invalid or blocklisted',
  repeatRto: 'Repeat RTO customer',
  duplicateOrder: 'Duplicate order (same phone and items)',
  stateMismatchHighValue: 'Billing and shipping state differ on a high-value order',
};

export const NOTIFICATION_EVENT_LABELS: Record<NotificationEvent, string> = {
  confirmation: 'Order confirmation (COD verify)',
  shipped: 'Shipped',
  outForDelivery: 'Out for delivery',
  delivered: 'Delivered',
  ndr: 'Delivery failed (NDR)',
  rto: 'Returning to origin (RTO)',
};
