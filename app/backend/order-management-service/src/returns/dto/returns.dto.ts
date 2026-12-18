import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
import { RETURN_REASONS, ReturnReason } from '@oms/oms-domain';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReturnListQueryDto {
  @IsOptional() @IsString() @MaxLength(24) tab?: string;
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
  @IsOptional() @IsIn(RETURN_REASONS) reason?: string;
  @IsOptional() @IsIn(['customer', 'marketplace', 'desk']) source?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsString() @MaxLength(16) refundMethod?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class PolicyCheckQueryDto {
  @IsUUID() orderId!: string;
  /** `<lineId>:<qty>,…`; empty = every returnable unit. */
  @IsOptional() @IsString() @MaxLength(4000) lines?: string;
  @IsOptional() @IsIn(RETURN_REASONS) reason?: ReturnReason;
}

export class ReturnItemDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) @Max(10_000) qty!: number;
  @IsOptional() @IsIn(RETURN_REASONS) reasonCode?: ReturnReason;
}

export class PickupAddressDto {
  @IsString() @MinLength(2) @MaxLength(255) name!: string;
  @IsString() @MinLength(8) @MaxLength(20) phone!: string;
  @IsString() @MinLength(3) @MaxLength(255) line1!: string;
  @IsOptional() @IsString() @MaxLength(255) line2?: string | null;
  @IsString() @MaxLength(100) city!: string;
  @IsString() @MaxLength(100) state!: string;
  @Matches(/^[1-9]\d{5}$/) pincode!: string;
}

export class CreateReturnDto {
  @IsUUID() orderId!: string;
  @IsIn(['customer', 'marketplace', 'desk']) source!: 'customer' | 'marketplace' | 'desk';
  @IsIn(RETURN_REASONS) reasonCode!: ReturnReason;
  @IsOptional() @IsString() @MaxLength(2000) comment?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) photos?: string[];
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReturnItemDto)
  items!: ReturnItemDto[];
  @IsOptional() @ValidateNested() @Type(() => PickupAddressDto) pickupAddress?: PickupAddressDto;
  @IsOptional() @IsString() @MaxLength(128) channelReturnId?: string;
  @IsOptional() @IsString() @MaxLength(64) reverseAwb?: string;
  @IsOptional() @IsString() @MaxLength(64) reverseCourier?: string;
  @IsOptional() @IsInt() @Min(0) amountPaise?: number;
  @IsOptional() @IsBoolean() overridePolicy?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) overrideNote?: string;
}

export class ApproveReturnDto {
  @IsOptional() @IsInt() @Min(0) refundProposalPaise?: number;
  @IsOptional()
  @IsIn(['gateway', 'bank_transfer', 'store_credit', 'marketplace'])
  refundMethod?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class ReasonDto {
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

export class NoteDto {
  @IsString() @MinLength(1) @MaxLength(2000) note!: string;
}

export class OptionalNoteDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

export class SchedulePickupDto {
  @IsOptional() @IsUUID() courierAccountId?: string;
}

export class MarkReceivedDto {
  @IsOptional() @IsUUID() locationId?: string;
}

export class GradeItemDto {
  @IsUUID() itemId!: string;
  @IsIn(['restock', 'refurbish', 'scrap']) grade!: 'restock' | 'refurbish' | 'scrap';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) photos?: string[];
}

export class GradeReturnDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GradeItemDto)
  items!: GradeItemDto[];
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class SimulateReverseDto {
  @IsIn(['picked_up', 'in_transit', 'delivered']) step!: 'picked_up' | 'in_transit' | 'delivered';
}
