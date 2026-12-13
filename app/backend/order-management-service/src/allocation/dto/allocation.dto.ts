import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const MODES = ['surface', 'air'] as const;

/** `POST /v1/orders/:id/allocate` — empty body takes the recommendation. */
export class AllocateDto {
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(MODES) mode?: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ReasonDto {
  @IsString() @MinLength(1) @MaxLength(500) reason!: string;
}

/** `POST /v1/orders/:id/assign-courier` — empty body re-runs courier allocation (courier at pack). */
export class AssignCourierDto {
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(MODES) mode?: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsInt() @Min(1) packedWeightG?: number;
  @IsOptional() @IsInt() @Min(1) lengthMm?: number;
  @IsOptional() @IsInt() @Min(1) widthMm?: number;
  @IsOptional() @IsInt() @Min(1) heightMm?: number;
}

export class ChangeShipFromDto {
  @IsUUID() locationId!: string;
  @IsString() @MinLength(1) @MaxLength(500) reason!: string;
}

export class SplitLineDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) qty!: number;
}

export class SplitGroupDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SplitLineDto)
  lines!: SplitLineDto[];
}

export class SplitDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SplitGroupDto)
  groups!: SplitGroupDto[];
}

/** Allocation actions on the shared `POST /v1/orders/bulk/:action` endpoint (addendum A1). */
export class BulkAllocationDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  ids!: string[];
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(MODES) mode?: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

// ---- Rules ----

export class RuleInputDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsObject() conditions?: Record<string, unknown>;
  @IsObject() outcome!: Record<string, unknown>;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class RulePatchDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsObject() conditions?: Record<string, unknown>;
  @IsOptional() @IsObject() outcome?: Record<string, unknown>;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ReorderRulesDto {
  @IsArray() @IsUUID('all', { each: true }) ids!: string[];
}

export class SimulateRulesDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => RuleInputDto)
  rules?: RuleInputDto[];
}

// ---- Courier performance ----

export class CourierPerformanceQuery {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsIn(['courier', 'lane', 'mode']) groupBy?: 'courier' | 'lane' | 'mode';
}

// ---- WMS stand-in ----

export class StockRowDto {
  @IsUUID() locationId!: string;
  @IsUUID() skuId!: string;
  @IsInt() @Min(0) onHand!: number;
}

export class StockStubDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => StockRowDto)
  rows!: StockRowDto[];
}

export class ShortPickDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) qtyShort!: number;
}

export class ChannelRuleDto {
  @IsString() @Matches(/^[a-z0-9_]{1,32}$/) channel!: string;
  @IsInt() @Min(0) priority!: number;
  @IsOptional() @IsArray() @IsString({ each: true }) states?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) skuCodes?: string[];
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
