import { LINE_STATUSES, ORDER_STATUSES } from '@oms/oms-domain';
import type { LineStatus, OrderStatus } from '@oms/oms-domain';
import type { ValueTransformer } from 'typeorm';

export { LINE_STATUSES, ORDER_STATUSES };
export type { LineStatus, OrderStatus };

/** Payment modes (Build Spec 1 §9). `credit` is B2B on payment terms. */
export const PAYMENT_MODES = ['cod', 'prepaid', 'credit', 'partial'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PAYMENT_STATUSES = ['pending', 'paid', 'partially_paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Where the order came from (§9 `source`). */
export const ORDER_SOURCES = ['channel', 'manual', 'b2b', 'import', 'api'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const FULFILMENT_TYPES = ['self', 'fba', 'fbf', 'marketplace'] as const;
export type FulfilmentType = (typeof FULFILMENT_TYPES)[number];

export interface PostalAddress {
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

/** Postgres bigint arrives as a string; paise values fit safely in a JS number (< 2^53). */
export const bigintToNumber: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};

/** Column options for a non-null money amount in paise. */
export const paise = {
  type: 'bigint',
  default: 0,
  transformer: bigintToNumber,
} as const;
