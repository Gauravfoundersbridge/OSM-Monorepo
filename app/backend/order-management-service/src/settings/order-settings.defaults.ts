/**
 * Default OMS order settings (Build Spec 1 §8.8). Money is integer paise; durations are hours
 * unless the name says otherwise. Values are conservative starting points: nothing automatic is
 * switched on that could ship, cancel or refund without a person deciding.
 *
 * Phase 5: the `allocation` and `sla` sections are stored per organisation (`order_settings`,
 * merged over these defaults by `OrderSettingsService`); the other sections stay defaults until P9.
 */

/** Weights of the balanced courier score (§10; lower score is better). */
export interface BalancedWeights {
  cost: number;
  tat: number;
  delivered: number;
  rto: number;
}

/** §8.8 Allocation. */
export interface AllocationSettings {
  autoAllocateOnConfirm: boolean;
  /** Courier picked when the order is allocated, or later at packing. */
  courierChosenAt: 'allocation' | 'pack';
  /** Not enough stock at one location: hold the order, or split it. */
  onPartialStock: 'hold' | 'split';
  /** Locations with only part of the stock may be ranked (split shipments allowed). */
  splitAllowed: boolean;
  balancedWeights: BalancedWeights;
  /** Label/AWB creation fails with the chosen courier: re-allocate to the next one (ClickPost). */
  fallbackOnLabelFailure: boolean;
}

/** §8.8 SLA. Channel/location specific hours live in `sla_definitions`; these are the fallbacks. */
export interface SlaSettings {
  confirmWithinHours: number;
  shipWithinHours: number;
  ndrResponseHours: number;
  /** A shipment not picked up this many hours after its cut-off is a pickup breach. */
  pickupGraceHours: number;
  /** Courier TAT when no rate card gives one for the lane. */
  defaultTatDays: number;
  /** Extra days added to the delivery promise shown to customers. */
  promiseBufferDays: number;
}

/** NDR automation (Build Spec 1 §7.1 automation, design note 07). Thresholds per brand. */
export interface NdrSettings {
  autoPrompt: boolean;
  promptChannels: ('whatsapp' | 'sms' | 'email')[];
  autoActionOnReply: boolean;
  noReplyAssignAfterHours: number;
  autoRtoAfterAttempts: number;
  autoRtoAfterDays: number;
  rtoImmediatelyOnRefused: boolean;
  priorityValuePaise: number;
  defaultReattemptSlot: string | null;
  /** NDR desk email per courier provider, for couriers without an NDR API. */
  courierNdrEmails: Record<string, string>;
}

export const DEFAULT_NDR_SETTINGS: NdrSettings = {
  autoPrompt: true,
  promptChannels: ['whatsapp'],
  autoActionOnReply: true,
  noReplyAssignAfterHours: 4,
  autoRtoAfterAttempts: 3,
  autoRtoAfterDays: 7,
  rtoImmediatelyOnRefused: false,
  priorityValuePaise: 500000,
  defaultReattemptSlot: null,
  courierNdrEmails: {},
};

export const DEFAULT_ALLOCATION_SETTINGS: AllocationSettings = {
  autoAllocateOnConfirm: false,
  courierChosenAt: 'pack',
  onPartialStock: 'hold',
  splitAllowed: false,
  balancedWeights: { cost: 0.4, tat: 0.3, delivered: 0.2, rto: 0.1 },
  fallbackOnLabelFailure: true,
};

export const DEFAULT_SLA_SETTINGS: SlaSettings = {
  confirmWithinHours: 24,
  shipWithinHours: 48,
  ndrResponseHours: 24,
  pickupGraceHours: 4,
  defaultTatDays: 5,
  promiseBufferDays: 0,
};

const OTHER_SECTIONS = {
  confirmationAndRisk: {
    autoConfirmPrepaid: true,
    autoConfirmCodBelowPaise: 0,
    codLimitPerOrderPaise: 5_000_000,
    confirmationTimeoutHours: 24,
    confirmationTimeoutAction: 'hold',
    riskBands: { low: 0, medium: 40, high: 70 },
  },
  holds: {
    autoHoldOnStockShort: true,
    autoHoldOnInvalidAddress: true,
    autoHoldOnPaymentPending: true,
    autoHoldOnFraudFlag: true,
  },
  cancellation: {
    customerSelfCancelWindowHours: 2,
    autoCancelUnconfirmedCodAfterHours: null,
  },
  invoicing: {
    invoiceAt: 'dispatch',
  },
  packaging: {
    boxPresets: [],
  },
  returns: {
    returnWindowDays: 7,
    autoApprove: false,
    refundMethodDefault: 'original_payment',
  },
  notifications: {
    shipped: { whatsapp: false, email: true, sms: false },
    outForDelivery: { whatsapp: false, email: true, sms: false },
    delivered: { whatsapp: false, email: true, sms: false },
    ndr: { whatsapp: false, email: true, sms: false },
    rto: { whatsapp: false, email: true, sms: false },
  },
} as const;

export type OrderSettings = typeof OTHER_SECTIONS & {
  allocation: AllocationSettings;
  sla: SlaSettings;
  ndr: NdrSettings;
};

/** Sections a brand can save today (`PATCH /settings/:section`). */
export const EDITABLE_SETTINGS_SECTIONS = ['allocation', 'sla', 'ndr'] as const;
export type EditableSettingsSection = (typeof EDITABLE_SETTINGS_SECTIONS)[number];

export const DEFAULT_ORDER_SETTINGS: OrderSettings = {
  confirmationAndRisk: OTHER_SECTIONS.confirmationAndRisk,
  holds: OTHER_SECTIONS.holds,
  allocation: DEFAULT_ALLOCATION_SETTINGS,
  cancellation: OTHER_SECTIONS.cancellation,
  sla: DEFAULT_SLA_SETTINGS,
  invoicing: OTHER_SECTIONS.invoicing,
  packaging: OTHER_SECTIONS.packaging,
  returns: OTHER_SECTIONS.returns,
  notifications: OTHER_SECTIONS.notifications,
  ndr: DEFAULT_NDR_SETTINGS,
};
