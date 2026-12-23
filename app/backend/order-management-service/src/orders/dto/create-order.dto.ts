import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMode } from '../entities/order.enums';

export const ORDER_CHANNELS = ['manual', 'api', 'csv'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

/** Modes a new order can be created with; `partial` arrives only from channels. */
export const CREATE_PAYMENT_MODES: readonly PaymentMode[] = ['cod', 'prepaid', 'credit'];

/** Money is whole paise (₹1 = 100), Build Spec 1 §9. Max ₹1 crore per field. */
const PAISE_MAX = 1_000_000_000;

export class AddressDto {
  @IsString() @Length(1, 255) line1!: string;
  @IsOptional() @IsString() @MaxLength(255) line2?: string;
  @IsOptional() @IsString() @MaxLength(255) landmark?: string;
  @IsString() @Length(1, 100) city!: string;
  @IsString() @Length(1, 100) state!: string;
  @Matches(/^[1-9][0-9]{5}$/, { message: 'pincode must be a 6-digit Indian pincode' })
  pincode!: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
}

export class CreateOrderLineDto {
  @IsString() @Length(1, 64) sku!: string;
  @IsString() @Length(1, 255) title!: string;
  @IsOptional() @IsString() @MaxLength(128) channelSku?: string;
  @IsOptional() @IsString() @MaxLength(16) hsnCode?: string;
  @IsInt() @Min(1) @Max(100000) qty!: number;
  @IsInt() @Min(0) @Max(PAISE_MAX) unitPricePaise!: number;
  @IsOptional() @IsInt() @Min(0) @Max(PAISE_MAX) discountPaise?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate?: number;
  @IsOptional() @IsInt() @Min(1) weightG?: number;
}

export class CreateOrderDto {
  /** Generated when left out (manual orders). */
  @IsOptional() @IsString() @Length(1, 64) orderNo?: string;
  @IsOptional() @IsIn(ORDER_CHANNELS) channel?: OrderChannel;
  @IsOptional() @IsString() @Length(1, 128) channelOrderId?: string;
  @IsOptional() @IsString() @Length(1, 128) channelOrderNo?: string;
  @IsIn(CREATE_PAYMENT_MODES) paymentMode!: PaymentMode;
  @IsOptional() @IsInt() @Min(0) @Max(PAISE_MAX) shippingChargedPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(PAISE_MAX) codChargePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(PAISE_MAX) giftwrapPaise?: number;
  /** Order-level discount on top of line discounts. */
  @IsOptional() @IsInt() @Min(0) @Max(PAISE_MAX) discountPaise?: number;
  @IsString() @Length(1, 255) customerName!: string;
  @Matches(/^(\+91)?[6-9][0-9]{9}$/, { message: 'customerPhone must be a 10-digit Indian mobile' })
  customerPhone!: string;
  @IsOptional() @IsEmail() customerEmail?: string;
  @ValidateNested() @Type(() => AddressDto) shippingAddress!: AddressDto;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) billingAddress?: AddressDto;
  @IsOptional() @IsUUID() shipFromLocationId?: string;
  @IsOptional() @IsDateString() orderDate?: string;
  @IsOptional() @IsBoolean() priority?: boolean;
  @IsOptional() @IsBoolean() isGift?: boolean;
  @IsOptional() @IsBoolean() isB2b?: boolean;
  @IsOptional() @IsString() @MaxLength(64) poNumber?: string;
  @IsOptional() @IsDateString() poDate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tags?: string[];
  @IsOptional() @IsString() @MaxLength(2000) customerNote?: string;
  /** Internal note (moves to order notes in P1-08). */
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsObject() channelRaw?: Record<string, unknown>;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  lines!: CreateOrderLineDto[];
}

/** Cancellation reason catalogue (§8.8 Cancellation); `note` adds free text. */
export const CANCEL_REASONS = [
  'customer_request',
  'duplicate',
  'address_unserviceable',
  'payment_failed',
  'out_of_stock',
  'fraud_suspected',
  'channel_cancelled',
  'not_confirmed',
  'risk_high',
  'other',
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  customer_request: 'Customer asked to cancel',
  duplicate: 'Duplicate order',
  address_unserviceable: 'Address not serviceable',
  payment_failed: 'Payment failed',
  out_of_stock: 'Out of stock',
  fraud_suspected: 'Suspected fraud',
  channel_cancelled: 'Cancelled on the channel',
  not_confirmed: 'Customer did not confirm',
  risk_high: 'High risk / not verified',
  other: 'Other',
};

/** Hold reason catalogue (§8.8 Holds: stock short, invalid address, payment pending, fraud flag). */
export const HOLD_REASONS = [
  'address_unverified',
  'payment_pending',
  'fraud_suspected',
  'customer_request',
  'stock_issue',
  'stock_short',
  'address_unserviceable',
  'customer_blocklisted',
  'risk_high',
  'cod_limit',
  'other',
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export const HOLD_REASON_LABELS: Record<HoldReason, string> = {
  customer_blocklisted: 'Customer on the blocklist',
  risk_high: 'High risk: verify first',
  cod_limit: 'COD above the limit',
  address_unverified: 'Address to be verified',
  payment_pending: 'Payment pending',
  fraud_suspected: 'Suspected fraud',
  customer_request: 'Customer asked to wait',
  stock_issue: 'Stock issue',
  stock_short: 'Stock short at every location',
  address_unserviceable: 'Address not serviceable by the courier',
  other: 'Other',
};

export class CancelOrderDto {
  @IsIn(CANCEL_REASONS) reasonCode!: CancelReason;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
