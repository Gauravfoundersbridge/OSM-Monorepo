import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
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
import { COURIER_MODES } from '../../couriers/providers';
import {
  COD_FEE_RULES,
  CodFeeRule,
  RATE_CARD_STATUSES,
  RTO_RULES,
  RateCardStatus,
  RtoRule,
  ZONE_RULE_KINDS,
  ZONE_SCHEMES,
  ZoneRuleKindValue,
  ZoneScheme,
} from '../rate-card.entity';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ZONE = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_PAISE = 100_000_000; // ₹10 lakh: far above any per-shipment charge

export class ListRateCardsQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(RATE_CARD_STATUSES) status?: RateCardStatus;
}

/** Card terms (§8.5, §9 `rate_cards`). Paise and grams are integers; percentages are 0–100. */
class RateCardTermsDto {
  @IsOptional() @IsIn(ZONE_SCHEMES) zoneScheme?: ZoneScheme;
  @IsOptional() @IsInt() @Min(1000) @Max(10000) volumetricDivisor?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100) fuelSurchargePct?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) codFeeFixedPaise?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100) codFeePct?: number;
  @IsOptional() @IsIn(COD_FEE_RULES) codFeeRule?: CodFeeRule;
  @IsOptional() @IsIn(RTO_RULES) rtoRule?: RtoRule;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) rtoFixedPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) reversePickupPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) minChargeableG?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100) gstPct?: number;
}

export class CreateRateCardDto extends RateCardTermsDto {
  @IsUUID() courierAccountId!: string;
  @IsString() @Length(1, 100) name!: string;
  @Matches(DATE, { message: 'effectiveFrom must be a date like 2026-12-01' })
  @IsISO8601({ strict: true })
  effectiveFrom!: string;
  @IsOptional()
  @Matches(DATE, { message: 'effectiveTo must be a date like 2026-12-31' })
  @IsISO8601({ strict: true })
  effectiveTo?: string;
}

export class UpdateRateCardDto extends RateCardTermsDto {
  @IsOptional() @IsString() @Length(1, 100) name?: string;
  @IsOptional()
  @Matches(DATE, { message: 'effectiveFrom must be a date like 2026-12-01' })
  @IsISO8601({ strict: true })
  effectiveFrom?: string;
  /** null clears the end date. */
  @IsOptional()
  @Matches(DATE, { message: 'effectiveTo must be a date like 2026-12-31' })
  @IsISO8601({ strict: true })
  effectiveTo?: string | null;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class RateSlabDto {
  @IsIn(COURIER_MODES) mode!: string;
  @Matches(ZONE, { message: 'zone may use letters, digits, dash and underscore (max 32)' })
  zone!: string;
  @IsInt() @Min(0) @Max(1_000_000) slabFromG!: number;
  @IsInt() @Min(1) @Max(1_000_000) slabToG!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) chargePaise!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) additionalPerG?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) additionalChargePaise?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) tatDays?: number | null;
}

export class ReplaceSlabsDto {
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => RateSlabDto)
  slabs!: RateSlabDto[];
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class ZoneRuleDto {
  @Matches(ZONE, { message: 'zone may use letters, digits, dash and underscore (max 32)' })
  zone!: string;
  @IsIn(ZONE_RULE_KINDS) kind!: ZoneRuleKindValue;
  @IsOptional() @IsInt() @Min(0) @Max(1000) priority?: number;
  @IsOptional() @IsObject() params?: Record<string, unknown>;
}

export class ReplaceZoneRulesDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ZoneRuleDto)
  rules!: ZoneRuleDto[];
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class CloneRateCardDto {
  /** Copy to another account of the same organisation (default: same account). */
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsString() @Length(1, 100) name?: string;
  @IsOptional()
  @Matches(DATE, { message: 'effectiveFrom must be a date like 2026-12-01' })
  @IsISO8601({ strict: true })
  effectiveFrom?: string;
}
