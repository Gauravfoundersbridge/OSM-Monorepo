import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ACCOUNT_STATUSES,
  CourierAccountStatus,
  LABEL_FORMATS,
  LabelFormat,
  TRACKING_METHODS,
  TrackingMethod,
} from '../courier-account.entity';
import {
  COURIER_MODES,
  COURIER_SERVICES,
  CourierMode,
  CourierService,
  PROVIDER_CODES,
} from '../providers';

export class ListCourierAccountsQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  @IsOptional() @IsIn(PROVIDER_CODES) provider?: string;
  @IsOptional() @IsIn(ACCOUNT_STATUSES) status?: CourierAccountStatus;
  @IsOptional() @IsIn(['direct', 'aggregator']) kind?: 'direct' | 'aggregator';
  @IsOptional() @IsUUID() parentAccountId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

class CourierAccountFields {
  @IsOptional() @IsString() @Length(1, 64) entityId?: string;
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(COURIER_MODES, { each: true })
  modes?: CourierMode[];
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(COURIER_SERVICES, { each: true })
  services?: CourierService[];
  @IsOptional() @IsIn(LABEL_FORMATS) labelFormat?: LabelFormat;
  @IsOptional() @IsIn(TRACKING_METHODS) trackingMethod?: TrackingMethod;
  @IsOptional() @IsInt() @Min(1000) @Max(10000) volumetricDivisor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) maxCodPaise?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) maxWeightG?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000_000) maxDeclaredValuePaise?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxLengthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxWidthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxHeightMm?: number;
  @IsOptional() @IsString() @Length(1, 64) aggregatorCourierId?: string;
}

export class CreateCourierAccountDto extends CourierAccountFields {
  @IsIn(PROVIDER_CODES, { message: `provider must be one of: ${PROVIDER_CODES.join(', ')}` })
  provider!: string;
  @IsString() @Length(1, 100) label!: string;
  /** Set for a courier used through an aggregator account (Shiprocket, ClickPost). */
  @IsOptional() @IsUUID() parentAccountId?: string;
}

export class UpdateCourierAccountDto extends CourierAccountFields {
  @IsOptional() @IsString() @Length(1, 100) label?: string;
  @IsOptional() @IsIn(ACCOUNT_STATUSES) status?: CourierAccountStatus;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class SetCredentialsDto {
  /** Field key → value. Blank removes a field. Values are encrypted and never returned. */
  @IsObject() values!: Record<string, string>;
}

export class RegisterLocationDto {
  @IsUUID() locationId!: string;
  /** The pickup location name/code registered at the courier, once known. */
  @IsOptional()
  @IsString()
  @Length(1, 64)
  @Matches(/^[^\r\n]+$/, { message: 'courierCode must be one line' })
  courierCode?: string;
}
