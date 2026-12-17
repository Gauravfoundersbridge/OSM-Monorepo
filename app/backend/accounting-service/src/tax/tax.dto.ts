import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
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
import { GST_TREATMENTS, GstDirection, GstTreatment } from './gst-calculator';
import { DeducteeKind } from './rules/tds-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const REGISTRATION_TYPES = [
  'regular',
  'composition',
  'sez_unit',
  'sez_developer',
  'casual',
] as const;
export const TAX_KINDS = ['gst', 'exempt', 'nil_rated', 'non_gst'] as const;
export const DEDUCTEE_KINDS: readonly DeducteeKind[] = [
  'individual_huf',
  'company',
  'firm',
  'other',
];

// ---------- GST registrations ----------

export class GstAddressDto {
  @IsOptional() @IsString() @MaxLength(200) line1?: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional()
  @Matches(/^[1-9][0-9]{5}$/, { message: 'pincode must be 6 digits' })
  pincode?: string;
}

class GstRegistrationFields {
  @IsOptional() @IsString() @Length(1, 200) legalName?: string;
  @IsOptional() @IsString() @MaxLength(200) tradeName?: string;
  @IsOptional() @IsIn(REGISTRATION_TYPES) registrationType?: (typeof REGISTRATION_TYPES)[number];
  @IsOptional() @IsIn(['monthly', 'quarterly']) filingFrequency?: 'monthly' | 'quarterly';
  @IsOptional() @Matches(DATE, DATE_MSG) cancelledOn?: string | null;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
  @IsOptional() @IsBoolean() aatoAbove5Cr?: boolean;
  @IsOptional() @Matches(DATE, DATE_MSG) einvoiceFrom?: string | null;
  @IsOptional() @IsBoolean() ewayBillEnabled?: boolean;
  @IsOptional() @IsString() @MaxLength(40) lutNumber?: string | null;
  @IsOptional() @Matches(DATE, DATE_MSG) lutValidFrom?: string | null;
  @IsOptional() @Matches(DATE, DATE_MSG) lutValidTo?: string | null;
  @IsOptional() @IsBoolean() roundOff?: boolean;
  @IsOptional() @ValidateNested() @Type(() => GstAddressDto) address?: GstAddressDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** GSTR-3B: claim ITC only for bills matched in GSTR-2B (default on). */
  @IsOptional() @IsBoolean() itcStrict?: boolean;
  /** GST portal user name (never the password or OTP). */
  @IsOptional() @IsString() @MaxLength(60) portalUsername?: string | null;
}

export class CreateGstRegistrationDto extends GstRegistrationFields {
  @IsUUID() entityId!: string;
  /** 15-character GSTIN; state, PAN and check character are verified. */
  @IsString() @Length(15, 15) gstin!: string;
  @Matches(DATE, DATE_MSG) effectiveFrom!: string;
}

export class UpdateGstRegistrationDto extends GstRegistrationFields {
  @IsOptional() @Matches(DATE, DATE_MSG) effectiveFrom?: string;
}

export class ListByEntityQuery {
  @IsUUID() entityId!: string;
}

export class ValidateGstinQuery {
  @IsString() @MaxLength(20) gstin!: string;
  @IsOptional() @Matches(PAN) pan?: string;
}

// ---------- tax rates ----------

export class ListTaxRatesQuery {
  @IsUUID() entityId!: string;
  /** Rates in force on this date (default today). */
  @IsOptional() @Matches(DATE, DATE_MSG) asOf?: string;
  /** Include old versions and inactive rates. */
  @IsOptional() @IsIn(['true', 'false']) all?: 'true' | 'false';
}

export class CreateTaxRateDto {
  @IsUUID() entityId!: string;
  @Matches(/^[A-Z0-9._-]{1,32}$/, { message: 'code: capitals, digits, dot, dash' }) code!: string;
  @IsString() @Length(1, 80) name!: string;
  @IsIn(TAX_KINDS) kind!: (typeof TAX_KINDS)[number];
  @Type(() => Number) @IsInt() @Min(0) @Max(10000) rateBp!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) cessBp?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_PAISE) cessPerUnitPaise?: number;
  @Matches(DATE, DATE_MSG) effectiveFrom!: string;
}

export class UpdateTaxRateDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

/** New rate from a date; the current version ends the day before. */
export class ReviseTaxRateDto {
  @Matches(DATE, DATE_MSG) effectiveFrom!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(10000) rateBp!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) cessBp?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_PAISE) cessPerUnitPaise?: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
}

// ---------- GST computation ----------

export class GstComputeLineDto {
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string;
  @IsOptional() @IsBoolean() isService?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) quantity?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) unitPricePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) discountPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) taxableValuePaise?: number;
  /** Tax rate code (GST18, EXEMPT…); the version in force on the document date is used. */
  @IsString() @MaxLength(32) taxCode!: string;
  @IsOptional() @IsBoolean() itcBlocked?: boolean;
}

export class GstComputeDto {
  @IsUUID() entityId!: string;
  /** Registration issuing (sale) or receiving (purchase); default: the entity's primary. */
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @Matches(DATE, DATE_MSG) date!: string;
  @IsIn(['sale', 'purchase']) direction!: GstDirection;
  @IsIn(GST_TREATMENTS) treatment!: GstTreatment;
  @IsOptional() @IsString() @MaxLength(15) counterpartyGstin?: string;
  /** State code; default: the counterparty GSTIN's state, else the registration's. */
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string;
  @IsOptional() @IsBoolean() reverseCharge?: boolean;
  /** Default: the registration's round-off setting. */
  @IsOptional() @IsBoolean() roundOff?: boolean;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => GstComputeLineDto)
  lines!: GstComputeLineDto[];
}

// ---------- TDS ----------

export class UpdateTaxSettingsDto {
  @IsUUID() entityId!: string;
  @IsOptional()
  @Matches(/^[A-Z]{4}[0-9]{5}[A-Z]$/, { message: 'tan must look like ABCD12345E' })
  tan?: string | null;
  @IsOptional() @IsString() @MaxLength(24) deductorCategory?: string;
  @IsOptional() @IsString() @MaxLength(120) responsiblePerson?: string | null;
  @IsOptional() @IsString() @MaxLength(80) responsibleDesignation?: string | null;
  @IsOptional() @IsBoolean() tdsEnabled?: boolean;
  @IsOptional() @IsBoolean() deducts194Q?: boolean;
  @IsOptional() @IsBoolean() tcs206C1HEnabled?: boolean;
}

export class SectionsQuery {
  @IsOptional() @Matches(DATE, DATE_MSG) asOf?: string;
}

class DeducteeFields {
  @IsUUID() entityId!: string;
  /** Contact (B3); until contacts exist, give the PAN or the name. */
  @IsOptional() @IsUUID() partyId?: string;
  @IsString() @Length(1, 200) deducteeName!: string;
  @IsOptional() @Matches(PAN, { message: 'pan must look like ABCDE1234F' }) pan?: string;
  @IsIn(DEDUCTEE_KINDS) deducteeKind!: DeducteeKind;
  @IsString() @MaxLength(12) section!: string;
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  /** Specified person under s.206AB (non-filer), for dates before Apr 2025. */
  @IsOptional() @IsBoolean() nonFiler?: boolean;
}

export class TdsComputeDto extends DeducteeFields {}

export class RecordTdsDeductionDto extends DeducteeFields {
  @IsOptional()
  @IsIn(['bill', 'payment', 'advance', 'manual'])
  sourceKind?: 'bill' | 'payment' | 'advance' | 'manual';
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsString() @MaxLength(64) reference?: string;
}

export class ReverseTdsDeductionDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class ListTdsDeductionsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/, { message: 'fy like 2026-27' }) fy?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(4) quarter?: number;
  @IsOptional() @IsString() @MaxLength(12) section?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsIn(['active', 'reversed']) status?: 'active' | 'reversed';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

export class ThresholdsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/, { message: 'fy like 2026-27' }) fy?: string;
}

export class CreateTdsCertificateDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() partyId?: string;
  @IsString() @Length(1, 200) deducteeName!: string;
  @Matches(PAN, { message: 'pan must look like ABCDE1234F' }) pan!: string;
  @IsString() @MaxLength(12) section!: string;
  @IsString() @Length(1, 40) certificateNo!: string;
  /** Rate the certificate allows, in basis points (0 for nil deduction). */
  @IsInt() @Min(0) @Max(10000) rateBp!: number;
  @IsInt() @Min(1) @Max(MAX_PAISE) limitPaise!: number;
  @Matches(DATE, DATE_MSG) validFrom!: string;
  @Matches(DATE, DATE_MSG) validTo!: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class UpdateTdsCertificateDto {
  @IsOptional() @IsString() @Length(1, 200) deducteeName?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) rateBp?: number;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) limitPaise?: number;
  @IsOptional() @Matches(DATE, DATE_MSG) validFrom?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) validTo?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// ---------- TCS ----------

export class Tcs206C1HDto {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) receiptPaise!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) yearReceiptsPaise!: number;
  @IsOptional() @IsBoolean() buyerDeducts194Q?: boolean;
  @IsOptional() @IsBoolean() buyerHasPan?: boolean;
}

export class GstTcsDto {
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(0) @Max(MAX_PAISE) netTaxablePaise!: number;
  @IsIn(['intra', 'inter']) supplyType!: 'intra' | 'inter';
}
