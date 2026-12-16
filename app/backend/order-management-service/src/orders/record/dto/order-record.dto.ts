import { Transform, Type } from 'class-transformer';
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
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AddressDto } from '../../dto/create-order.dto';

const PAISE_MAX = 1_000_000_000;

/** Exception flags an order can carry (§5.1 Exceptions view). */
export const ORDER_EXCEPTIONS = [
  'unmapped_sku',
  'invalid_address',
  'failed_label',
  'sync_error',
  'stock_short',
  'short_pick',
] as const;
export type OrderException = (typeof ORDER_EXCEPTIONS)[number];

const trimTags = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((tag) => (typeof tag === 'string' ? tag.trim() : tag)) : value;

export class TagsDto {
  @Transform(trimTags)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tags!: string[];
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class CreateNoteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 5000)
  body!: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) mentions?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) attachments?: string[];
}

/** Header fields editable before Shipped (§11 PATCH /orders/{id}). Absent = unchanged. */
export class UpdateOrderDto {
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional() @IsBoolean() priority?: boolean;
  @IsOptional()
  @Transform(trimTags)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tags?: string[];
  /** null clears. */
  @IsOptional() @IsString() @MaxLength(2000) customerNote?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsUUID() shipFromLocationId?: string | null;
  @IsOptional() @IsDateString() promiseDate?: string | null;
  @IsOptional() @IsDateString() shipBy?: string | null;
  @IsOptional() @IsBoolean() isGift?: boolean;
  @IsOptional() @IsString() @Length(1, 255) customerName?: string;
  @IsOptional() @IsEmail() customerEmail?: string | null;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) billingAddress?: AddressDto | null;
}

export class EditLineDto {
  /** Existing line to keep or change; leave out to add a new line. */
  @IsOptional() @IsUUID() id?: string;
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

export class ReplaceLinesDto {
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EditLineDto)
  lines!: EditLineDto[];
}

/**
 * Shipping address edit. Deliberately lenient: an address with a bad pincode or a missing
 * city/state is saved and flagged `invalid_address` for the desk (§5.1), not rejected.
 */
export class ShippingAddressDto {
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsString() @Length(1, 255) line1!: string;
  @IsOptional() @IsString() @MaxLength(255) line2?: string;
  @IsOptional() @IsString() @MaxLength(255) landmark?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(100) state?: string;
  @IsString() @MaxLength(12) pincode!: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
}

export class ListExceptionsQuery {
  @IsOptional() @IsString() @MaxLength(512) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  /** order_date or total_paise; `-` prefix = descending. Default -order_date. */
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  @IsOptional() @IsIn(ORDER_EXCEPTIONS) exception?: OrderException;
}
