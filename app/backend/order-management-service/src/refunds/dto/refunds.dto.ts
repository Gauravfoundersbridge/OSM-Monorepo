import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { REFUND_REASONS, REFUND_SOURCES, RefundReason, RefundSource } from '@oms/oms-domain';

export class RefundListQueryDto {
  @IsOptional() @IsString() @MaxLength(24) tab?: string;
  @IsOptional() @IsIn(REFUND_SOURCES) source?: string;
  @IsOptional() @IsIn(REFUND_REASONS) reason?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minPaise?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPaise?: number;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class BankDetailsDto {
  @IsString() @MinLength(2) @MaxLength(128) accountName!: string;
  @Matches(/^\d{6,18}$/, { message: 'accountNumber must be 6 to 18 digits' })
  accountNumber!: string;
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'ifsc must look like HDFC0001234' }) ifsc!: string;
  @IsOptional() @IsString() @MaxLength(64) upiId?: string | null;
}

export class CreateRefundDto {
  @IsUUID() orderId!: string;
  @IsOptional() @IsUUID() returnId?: string;
  @IsOptional() @IsIn(REFUND_SOURCES) source?: RefundSource;
  @IsInt() @Min(1) @Max(10_000_000_000) amountPaise!: number;
  @IsIn(REFUND_REASONS) reason!: RefundReason;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @ValidateNested() @Type(() => BankDetailsDto) bankDetails?: BankDetailsDto;
}

export class RefundNoteDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class RefundRejectDto {
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

export class RefundCompleteDto {
  @IsOptional() @IsString() @MaxLength(64) utr?: string;
  @IsOptional() @IsString() @MaxLength(128) reference?: string;
}

export class RefundBulkDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
}
