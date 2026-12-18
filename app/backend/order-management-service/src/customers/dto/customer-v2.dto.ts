import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class PatchCustomerDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) displayName?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsBoolean() whatsappConsent?: boolean | null;
  @IsOptional() @IsBoolean() emailConsent?: boolean | null;
}

export class BlockCustomerDto {
  @IsIn(['cod', 'all']) scope!: 'cod' | 'all';
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

export class UnblockCustomerDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class RevealDto {
  @IsIn(['phone', 'email']) field!: 'phone' | 'email';
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class MergeRequestDto {
  @IsUUID() mergeId!: string;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class CreditAdjustmentDto {
  @Type(() => Number) @IsInt() @Min(-100_000_000) @Max(100_000_000) amountPaise!: number;
  @IsString() @MinLength(3) @MaxLength(500) note!: string;
}

export class MergeListQueryDto {
  @IsOptional() @IsIn(['pending', 'approved', 'rejected', 'all']) status?: string;
}
