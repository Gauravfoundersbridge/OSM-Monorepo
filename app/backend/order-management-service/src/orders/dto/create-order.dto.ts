import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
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

const money = { maxDecimalPlaces: 2 };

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
  @IsString() @Length(1, 255) name!: string;
  @IsOptional() @IsString() @MaxLength(16) hsnCode?: string;
  @IsInt() @Min(1) @Max(100000) quantity!: number;
  @IsNumber(money) @Min(0) unitPrice!: number;
  @IsOptional() @IsNumber(money) @Min(0) discountAmount?: number;
  @IsOptional() @IsNumber(money) @Min(0) @Max(100) taxRate?: number;
  @IsOptional() @IsInt() @Min(1) weightGrams?: number;
}

export class CreateOrderDto {
  /** Generated when left out (manual orders). */
  @IsOptional() @IsString() @Length(1, 64) orderNumber?: string;
  @IsOptional() @IsIn(ORDER_CHANNELS) channel?: OrderChannel;
  @IsOptional() @IsString() @Length(1, 128) channelOrderId?: string;
  @IsEnum(PaymentMode) paymentMode!: PaymentMode;
  @IsOptional() @IsNumber(money) @Min(0) shippingAmount?: number;
  /** Order-level discount on top of line discounts. */
  @IsOptional() @IsNumber(money) @Min(0) discountAmount?: number;
  @IsString() @Length(1, 255) customerName!: string;
  @Matches(/^(\+91)?[6-9][0-9]{9}$/, { message: 'customerPhone must be a 10-digit Indian mobile' })
  customerPhone!: string;
  @IsOptional() @IsEmail() customerEmail?: string;
  @ValidateNested() @Type(() => AddressDto) shippingAddress!: AddressDto;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) billingAddress?: AddressDto;
  @IsOptional() @IsUUID() pickupLocationId?: string;
  @IsOptional() @IsDateString() orderedAt?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsObject() channelPayload?: Record<string, unknown>;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  lines!: CreateOrderLineDto[];
}

export class CancelOrderDto {
  @IsString() @Length(1, 500) reason!: string;
}
