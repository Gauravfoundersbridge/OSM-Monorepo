import { RETURN_REASONS, ReturnReason } from '@oms/oms-domain';
import {
  CancellationSettings,
  ConfirmationAndRiskSettings,
  DEFAULT_CANCELLATION,
  DEFAULT_CONFIRMATION_AND_RISK,
  DEFAULT_HOLDS,
  DEFAULT_INVOICING,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_PACKAGING,
  DEFAULT_PRICING,
  HoldsSettings,
  InvoicingSettings,
  NotificationsSettings,
  PackagingSettings,
  PricingSettings,
} from './p9-sections';
/**
 * Default OMS order settings (Build Spec 1 §8.8). Money is integer paise; durations are hours
 * unless the name says otherwise. Values are conservative starting points: nothing automatic is
 * switched on that could ship, cancel or refund without a person deciding.
 *
 * Phase 5: the `allocation` and `sla` sections are stored per organisation (`order_settings`,
 * merged over these defaults by `OrderSettingsService`). Phase 9 makes every §8.8 section editable
 * (`p9-sections.ts`).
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

/** Returns policy (Build Spec 1 §7.2, §10; design note 08). */
export interface ReturnsSettings {
  returnWindowDays: number;
  /** Per-channel window override, e.g. `{ shopify: 15 }`. */
  windowByChannel: Record<string, number>;
  autoApprove: boolean;
  /** Auto-approve only when the refund proposal is at most this. */
  autoApproveMaxPaise: number;
  allowedReasons: ReturnReason[];
  nonReturnableSkus: string[];
  reverseShippingDeductionPaise: number;
  restockingFeePercent: number;
  /** false → the refund starts at `received`, without waiting for QC. */
  requireQc: boolean;
  /** Refund at pickup for customers tagged `trusted` (§10 `refund_on_pickup`). */
  refundOnPickup: boolean;
  refundMethodDefault: 'original_payment' | 'store_credit';
  /** Where reverse pickups go; null → the order's ship-from location. */
  returnLocationId: string | null;
}

export const DEFAULT_RETURNS_SETTINGS: ReturnsSettings = {
  returnWindowDays: 7,
  windowByChannel: {},
  autoApprove: false,
  autoApproveMaxPaise: 300000,
  allowedReasons: [...RETURN_REASONS],
  nonReturnableSkus: [],
  reverseShippingDeductionPaise: 0,
  restockingFeePercent: 0,
  requireQc: true,
  refundOnPickup: false,
  refundMethodDefault: 'original_payment',
  returnLocationId: null,
};

/** Refund approval chain by amount (§7.4). */
export interface RefundsSettings {
  autoApproveUpToPaise: number;
  secondApprovalAbovePaise: number;
}

export const DEFAULT_REFUNDS_SETTINGS: RefundsSettings = {
  autoApproveUpToPaise: 100000,
  secondApprovalAbovePaise: 2000000,
};

/** RTO tracking (§7.3). */
export interface RtoSettings {
  /** Days after the expected arrival before a lost-in-RTO claim draft is raised. */
  claimAfterDays: number;
  /** RTO transit days per courier provider; missing → the shipment's TAT, else `defaultRtoTatDays`. */
  rtoTatDaysByProvider: Record<string, number>;
  defaultRtoTatDays: number;
}

export const DEFAULT_RTO_SETTINGS: RtoSettings = {
  claimAfterDays: 7,
  rtoTatDaysByProvider: {},
  defaultRtoTatDays: 7,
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

export interface OrderSettings {
  confirmationAndRisk: ConfirmationAndRiskSettings;
  holds: HoldsSettings;
  cancellation: CancellationSettings;
  invoicing: InvoicingSettings;
  packaging: PackagingSettings;
  pricing: PricingSettings;
  notifications: NotificationsSettings;
  allocation: AllocationSettings;
  sla: SlaSettings;
  ndr: NdrSettings;
  returns: ReturnsSettings;
  refunds: RefundsSettings;
  rto: RtoSettings;
}

/** Sections a brand can save today (`PATCH /settings/:section`). */
export const EDITABLE_SETTINGS_SECTIONS = [
  'allocation',
  'sla',
  'ndr',
  'returns',
  'refunds',
  'rto',
  'confirmationAndRisk',
  'holds',
  'cancellation',
  'invoicing',
  'packaging',
  'pricing',
  'notifications',
] as const;

/** Phase 9 sections: validated by shape (`validateSection`) and deep-merged. */
export const SHAPE_VALIDATED_SECTIONS = [
  'confirmationAndRisk',
  'holds',
  'cancellation',
  'invoicing',
  'packaging',
  'pricing',
  'notifications',
] as const;
export type EditableSettingsSection = (typeof EDITABLE_SETTINGS_SECTIONS)[number];

export const DEFAULT_ORDER_SETTINGS: OrderSettings = {
  confirmationAndRisk: DEFAULT_CONFIRMATION_AND_RISK,
  holds: DEFAULT_HOLDS,
  allocation: DEFAULT_ALLOCATION_SETTINGS,
  cancellation: DEFAULT_CANCELLATION,
  sla: DEFAULT_SLA_SETTINGS,
  invoicing: DEFAULT_INVOICING,
  packaging: DEFAULT_PACKAGING,
  pricing: DEFAULT_PRICING,
  returns: DEFAULT_RETURNS_SETTINGS,
  notifications: DEFAULT_NOTIFICATIONS,
  ndr: DEFAULT_NDR_SETTINGS,
  refunds: DEFAULT_REFUNDS_SETTINGS,
  rto: DEFAULT_RTO_SETTINGS,
};
