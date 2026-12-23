import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ORDER_SOURCES,
  ORDER_STATUSES,
  OrderSource,
  OrderStatus,
  PAYMENT_MODES,
  PaymentMode,
} from '../entities/order.enums';

const PAISE_MAX = 1_000_000_000;

/** Query strings carry booleans as text. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value;

/** `a,b,c` → ['a','b','c']. */
const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : value;

export const ORDER_SORT_KEYS = ['order_date', 'total_paise', 'ship_by', 'sla'] as const;

/** `GET /v1/orders` (§5.1 filters, §11 list conventions). */
export class ListOrdersQuery {
  @IsOptional() @IsIn(ORDER_STATUSES) status?: OrderStatus;
  /** Several statuses, comma separated. */
  @IsOptional() @Transform(toList) @IsIn(ORDER_STATUSES, { each: true }) statusIn?: OrderStatus[];
  @IsOptional() @IsIn(PAYMENT_MODES) paymentMode?: PaymentMode;
  /** Phase 9 risk filters (§5.1 "Risk band"). */
  @IsOptional() @IsIn(['low', 'medium', 'high']) riskBand?: 'low' | 'medium' | 'high';
  @IsOptional()
  @IsIn(['awaiting_customer', 'desk_call', 'confirmed', 'cancelled'])
  confirmationStatus?: 'awaiting_customer' | 'desk_call' | 'confirmed' | 'cancelled';
  /** Channel code (manual, csv, api, later shopify, amazon, …). */
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
  @IsOptional() @IsIn(ORDER_SOURCES) source?: OrderSource;
  @IsOptional() @Transform(toBoolean) @IsBoolean() priority?: boolean;
  @IsOptional() @Transform(toBoolean) @IsBoolean() isB2b?: boolean;
  /** Orders with an open SLA breach (Phase 5). */
  @IsOptional() @Transform(toBoolean) @IsBoolean() slaBreached?: boolean;
  /** Open orders due within 2 hours (process_by before confirmation, ship_by after), not breached. */
  @IsOptional() @Transform(toBoolean) @IsBoolean() slaAtRisk?: boolean;
  @IsOptional() @IsString() @MaxLength(40) tag?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(PAISE_MAX) minTotalPaise?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(PAISE_MAX) maxTotalPaise?: number;
  @IsOptional() @Matches(/^[0-9]{6}$/, { message: 'pincode must be 6 digits' }) pincode?: string;
  /** Contains match (trigram index) on order no, channel order id, customer name or phone. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;

  /**
   * `order_date`, `total_paise`, `ship_by` or `sla` (time left: process_by before confirmation,
   * ship_by after; soonest first, none last); prefix `-` for descending. Default `-order_date`.
   */
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  @IsOptional() @IsString() @MaxLength(512) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;

  /** Legacy offset paging; used only when `page` is given and `cursor` is not. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
