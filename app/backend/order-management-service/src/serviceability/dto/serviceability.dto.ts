import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OVERRIDE_ACTIONS, OverrideAction } from '../entities/serviceability-override.entity';
import { SHIPPING_MODES, ShippingMode } from '../entities/serviceability.entity';

const PINCODE = /^[1-9][0-9]{5}$/;
const PINCODE_MESSAGE = 'pincode must be 6 digits and not start with 0';
/** Query strings arrive as text: yes/true/1 → true, no/false/0 → false. */
const toBool = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(v)) return true;
  if (['false', '0', 'no', 'n'].includes(v)) return false;
  return value;
};

export class ListServiceabilityQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  /** Full pincode, or a 1–5 digit prefix. */
  @IsOptional()
  @Matches(/^[0-9]{1,6}$/, { message: 'pincode must be up to 6 digits' })
  pincode?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(SHIPPING_MODES) mode?: ShippingMode;
  @IsOptional() @Transform(toBool) @IsBoolean() cod?: boolean;
}

export class ImportServiceabilityDto {
  @IsUUID() courierAccountId!: string;
  @IsOptional() @IsIn(['file', 'manual', 'seed']) source?: 'file' | 'manual' | 'seed';
}

export class LookupServiceabilityQuery {
  @Matches(PINCODE, { message: PINCODE_MESSAGE }) pincode!: string;
  @IsOptional() @Transform(toBool) @IsBoolean() cod?: boolean;
  /** Dead weight in grams. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) weight?: number;
  @IsOptional() @IsIn(SHIPPING_MODES) mode?: ShippingMode;
  @IsOptional() @Transform(toBool) @IsBoolean() reverse?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) codAmountPaise?: number;
}

export class ListOverridesQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional()
  @Matches(/^[0-9]{1,6}$/, { message: 'pincode must be up to 6 digits' })
  pincode?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(OVERRIDE_ACTIONS) action?: OverrideAction;
}

export class CreateOverrideDto {
  @Matches(PINCODE, { message: PINCODE_MESSAGE }) pincode!: string;
  @IsUUID() courierAccountId!: string;
  @IsIn(OVERRIDE_ACTIONS) action!: OverrideAction;
  @IsString() @Length(1, 255) reason!: string;
  @IsOptional() @IsDateString() expiresAt?: string;
}
