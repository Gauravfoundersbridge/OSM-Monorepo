import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
  IsArray,
  IsObject,
  IsString,
  MaxLength,
} from 'class-validator';
import { RETURN_REASONS, ReturnReason } from '@oms/oms-domain';

export class BalancedWeightsDto {
  @IsNumber() @Min(0) @Max(1) cost!: number;
  @IsNumber() @Min(0) @Max(1) tat!: number;
  @IsNumber() @Min(0) @Max(1) delivered!: number;
  @IsNumber() @Min(0) @Max(1) rto!: number;
}

/** `PATCH /settings/allocation`: any subset of the section. */
export class AllocationSettingsPatchDto {
  @IsOptional() @IsBoolean() autoAllocateOnConfirm?: boolean;
  @IsOptional() @IsIn(['allocation', 'pack']) courierChosenAt?: 'allocation' | 'pack';
  @IsOptional() @IsIn(['hold', 'split']) onPartialStock?: 'hold' | 'split';
  @IsOptional() @IsBoolean() splitAllowed?: boolean;
  @IsOptional()
  @ValidateNested()
  @Type(() => BalancedWeightsDto)
  balancedWeights?: BalancedWeightsDto;
  @IsOptional() @IsBoolean() fallbackOnLabelFailure?: boolean;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

/** `PATCH /settings/sla`: any subset of the section. Hours are whole hours. */
export class SlaSettingsPatchDto {
  @IsOptional() @IsInt() @Min(1) @Max(720) confirmWithinHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(720) shipWithinHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(720) ndrResponseHours?: number;
  @IsOptional() @IsInt() @Min(0) @Max(72) pickupGraceHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) defaultTatDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(15) promiseBufferDays?: number;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

/** `PATCH /settings/ndr`: any subset of the section (design note 07). */
export class NdrSettingsPatchDto {
  @IsOptional() @IsBoolean() autoPrompt?: boolean;
  @IsOptional()
  @IsArray()
  @IsIn(['whatsapp', 'sms', 'email'], { each: true })
  promptChannels?: ('whatsapp' | 'sms' | 'email')[];
  @IsOptional() @IsBoolean() autoActionOnReply?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(168) noReplyAssignAfterHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10) autoRtoAfterAttempts?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) autoRtoAfterDays?: number;
  @IsOptional() @IsBoolean() rtoImmediatelyOnRefused?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) priorityValuePaise?: number;
  @IsOptional() @IsString() @MaxLength(32) defaultReattemptSlot?: string | null;
  @IsOptional() @IsObject() courierNdrEmails?: Record<string, string>;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

/** `PATCH /settings/returns` (design note 08). */
export class ReturnsSettingsPatchDto {
  @IsOptional() @IsInt() @Min(0) @Max(365) returnWindowDays?: number;
  @IsOptional() @IsObject() windowByChannel?: Record<string, number>;
  @IsOptional() @IsBoolean() autoApprove?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) autoApproveMaxPaise?: number;
  @IsOptional() @IsArray() @IsIn(RETURN_REASONS, { each: true }) allowedReasons?: ReturnReason[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  nonReturnableSkus?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) reverseShippingDeductionPaise?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) restockingFeePercent?: number;
  @IsOptional() @IsBoolean() requireQc?: boolean;
  @IsOptional() @IsBoolean() refundOnPickup?: boolean;
  @IsOptional()
  @IsIn(['original_payment', 'store_credit'])
  refundMethodDefault?: 'original_payment' | 'store_credit';
  @IsOptional() @IsString() @MaxLength(64) returnLocationId?: string | null;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

/** `PATCH /settings/refunds`. */
export class RefundsSettingsPatchDto {
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) autoApproveUpToPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) secondApprovalAbovePaise?: number;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

/** `PATCH /settings/rto`. */
export class RtoSettingsPatchDto {
  @IsOptional() @IsInt() @Min(1) @Max(60) claimAfterDays?: number;
  @IsOptional() @IsObject() rtoTatDaysByProvider?: Record<string, number>;
  @IsOptional() @IsInt() @Min(1) @Max(60) defaultRtoTatDays?: number;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
