import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AddressDto } from '../../orders/dto/create-order.dto';
import { LOCATION_TYPES, LocationType } from '../entities/location.entity';

/** Codes are what people type on screens and in CSVs: letters, digits, dash, underscore, dot. */
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CODE_MESSAGE = 'code may use only letters, digits, dot, dash and underscore';
/** GSTIN: 2-digit state code, PAN, entity number, Z, check character. */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Indian mobile or landline: optional +91/0, 10 digits (spaces and dashes allowed). */
const PHONE = /^(\+91[ -]?|0)?[0-9][0-9 -]{8,12}[0-9]$/;
const PHONE_MESSAGE = 'contactPhone must be a valid phone number';
const toBool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ListMasterDataQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  /** Matches code or name/title. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() isActive?: boolean;
}

export class ListLocationsQuery extends ListMasterDataQuery {
  @IsOptional() @IsIn(LOCATION_TYPES) type?: LocationType;
}

export class CreateLocationDto {
  @IsString() @Length(1, 32) @Matches(CODE, { message: CODE_MESSAGE }) code!: string;
  @IsString() @Length(1, 255) name!: string;
  @IsIn(LOCATION_TYPES) type!: LocationType;
  @ValidateNested() @Type(() => AddressDto) address!: AddressDto;
  @IsOptional()
  @Matches(GSTIN, { message: 'gstin must be a valid 15-character GSTIN' })
  gstin?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @Length(1, 120) contactName?: string;
  @IsOptional() @Matches(PHONE, { message: PHONE_MESSAGE }) contactPhone?: string;
  @IsOptional() @IsEmail() @MaxLength(160) contactEmail?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

/** PATCH /v1/locations/:id — every field optional; `version` guards against lost updates. */
export class UpdateLocationDto {
  @IsOptional() @IsString() @Length(1, 32) @Matches(CODE, { message: CODE_MESSAGE }) code?: string;
  @IsOptional() @IsString() @Length(1, 255) name?: string;
  @IsOptional() @IsIn(LOCATION_TYPES) type?: LocationType;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) address?: AddressDto;
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(GSTIN, { message: 'gstin must be a valid 15-character GSTIN' })
  gstin?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Length(1, 120)
  contactName?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(PHONE, { message: PHONE_MESSAGE })
  contactPhone?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEmail()
  @MaxLength(160)
  contactEmail?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class ListLocationsWithRegistrationsQuery extends ListLocationsQuery {
  /** `registrations` adds each location's status with the brand's courier accounts. */
  @IsOptional() @IsIn(['registrations']) include?: 'registrations';
}

export class CreateSkuDto {
  @IsString() @Length(1, 64) @Matches(CODE, { message: CODE_MESSAGE }) code!: string;
  @IsString() @Length(1, 255) title!: string;
  @IsOptional()
  @Matches(/^[0-9]{4,8}$/, { message: 'hsnCode must be 4 to 8 digits' })
  hsnCode?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) weightG?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) lengthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) breadthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) heightMm?: number;
  /** Whole paise; max ₹1 crore. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) mrpPaise?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SearchPincodesQuery {
  /** Pincode prefix (digits) or city/district name. */
  @IsOptional() @IsString() @MaxLength(64) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}
