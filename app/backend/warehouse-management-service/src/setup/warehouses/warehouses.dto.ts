import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumberString,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { WMS_LOCATION_KINDS, WmsLocationKind } from '@oms/shared-types';
import { ListQueryDto } from '../../common/pagination/list-query';

export const CODE_PATTERN = /^[A-Z0-9-]{1,32}$/;

export class ListWarehousesQuery extends ListQueryDto {
  @IsOptional() @IsIn(WMS_LOCATION_KINDS) kind?: WmsLocationKind;
  @IsOptional() @IsIn(['active', 'closed']) status?: 'active' | 'closed';
}

export class CreateWarehouseDto {
  @Matches(CODE_PATTERN, { message: 'code must be 1-32 of A-Z, 0-9, -' }) code!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsIn(WMS_LOCATION_KINDS) kind!: WmsLocationKind;
  @IsOptional() @IsIn(['marketplace_fc', 'dark_store', 'job_worker']) subKind?: string;
  @IsOptional() @IsObject() address?: Record<string, string>;
  @IsOptional()
  @Matches(/^[0-9A-Z]{15}$/, { message: 'gstin must be 15 characters' })
  gstin?: string;
  @IsOptional() @Matches(/^[0-9]{2}$/) stateCode?: string;
  @IsOptional()
  @Matches(/^[1-9][0-9]{5}$/, { message: 'pincode must be 6 digits' })
  pincode?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsBoolean() isSellable?: boolean;
}

export class UpdateWarehouseDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsObject() address?: Record<string, string>;
  @IsOptional() @Matches(/^[0-9A-Z]{15}$/) gstin?: string;
  @IsOptional() @Matches(/^[0-9]{2}$/) stateCode?: string;
  @IsOptional() @Matches(/^[1-9][0-9]{5}$/) pincode?: string;
  @IsOptional() @IsString() timezone?: string;
}

export class CloneWarehouseDto {
  @Matches(CODE_PATTERN) code!: string;
  @IsString() @Length(1, 120) name!: string;
}

/** Thresholds live on warehouse_profiles (task.md §8.1). */
export class UpdateThresholdsDto {
  @IsInt() version!: number;
  @IsOptional() @IsIn(['none', 'by_item_class', 'all']) qcPolicy?: 'none' | 'by_item_class' | 'all';
  @IsOptional() @IsNumberString() weightTolerancePct?: string;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) manualQtyThreshold?: number;
  @IsOptional() @Matches(/^[0-9]+$/) adjustmentApprovalPaise?: string;
  @IsOptional() @Matches(/^[0-9]+$/) adjustmentOwnerApprovalPaise?: string;
  @IsOptional() @IsNumberString() countVariancePct?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) reservationExpiryHours?: number;
  @IsOptional() @IsBoolean() strictFefo?: boolean;
  @IsOptional()
  @Matches(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/, { message: 'Excess tolerance is 0–100 %' })
  receiptExcessTolerancePct?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) putawayAgeingHours?: number;
}
