import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const CHANNEL = /^[a-z0-9_-]{2,32}$/;

export class CreateBoxPresetDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsInt() @Min(1) @Max(5000) lengthMm!: number;
  @IsInt() @Min(1) @Max(5000) widthMm!: number;
  @IsInt() @Min(1) @Max(5000) heightMm!: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) tareG?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) costPaise?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateBoxPresetDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsInt() @Min(1) @Max(5000) lengthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5000) widthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5000) heightMm?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) tareG?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) costPaise?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class CreateChannelFeeRuleDto {
  @IsString() @Matches(CHANNEL) channel!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(64) category?:
    string | null;
  @IsOptional() @IsInt() @Min(0) minPricePaise?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) maxPricePaise?: number | null;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) commissionPercent!: number;
  @IsOptional() @IsInt() @Min(0) fixedFeePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) priority?: number;
}

export class UpdateChannelFeeRuleDto {
  @IsOptional() @IsString() @Matches(CHANNEL) channel?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(64) category?:
    string | null;
  @IsOptional() @IsInt() @Min(0) minPricePaise?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) maxPricePaise?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) commissionPercent?: number;
  @IsOptional() @IsInt() @Min(0) fixedFeePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) priority?: number;
}

export class ListFeeRulesQuery {
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
}
