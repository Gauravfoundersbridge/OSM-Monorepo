import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsNumberString,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  WMS_EXPECTATION_STATUSES,
  WMS_GRN_STATUSES,
  WMS_INBOUND_KINDS,
  WMS_PUTAWAY_TARGETS,
  WMS_PUTAWAY_TASK_STATUSES,
  WmsExpectationStatus,
  WmsGrnStatus,
  WmsInboundKind,
  WmsPutawayTarget,
  WmsPutawayTaskStatus,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EXPECTED_KINDS = ['po', 'asn', 'transfer', 'return'] as const;

// ---------------------------------------------------------------- expectations (P5-BE-01)
export class ExpectationLineDto {
  @IsUUID() skuId!: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() expectedQty!: number;
  @IsOptional() @IsNumberString({ no_symbols: true }) unitCostPaise?: string;
  @IsOptional() @IsBoolean() batchRequired?: boolean;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class CreateExpectationDto {
  @IsUUID() locationId!: string;
  @IsIn(EXPECTED_KINDS) kind!: Exclude<WmsInboundKind, 'blind'>;
  @IsString() @Length(1, 60) referenceNo!: string;
  @IsOptional() @IsString() @MaxLength(120) vendorName?: string;
  @IsOptional() @IsUUID() vendorPartyId?: string;
  @Matches(DATE) expectedOn!: string;
  @IsOptional() @IsDateString() appointmentAt?: string;
  @IsOptional() @IsString() @MaxLength(40) dock?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ExpectationLineDto)
  lines!: ExpectationLineDto[];
}

export class ImportExpectationsDto {
  @IsUUID() locationId!: string;
  /** CSV: reference_no, kind, vendor, expected_on, sku_code, expected_qty, unit_cost_paise */
  @IsString() @Length(1, 2_000_000) csv!: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class AppointmentDto {
  @IsDateString() appointmentAt!: string;
  @IsOptional() @IsString() @MaxLength(40) dock?: string;
}

export class CloseExpectationDto {
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListExpectationsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_EXPECTATION_STATUSES) status?: WmsExpectationStatus;
  @IsOptional() @IsIn(WMS_INBOUND_KINDS) kind?: WmsInboundKind;
  @IsOptional() @IsIn(['open', 'closed']) state_group?: 'open' | 'closed';
  @IsOptional() @IsIn(['today', 'overdue', 'week']) due?: 'today' | 'overdue' | 'week';
}

/** Books stub (P5-INT-01): `books.purchase_order.approved` → expectation, idempotent per event. */
export class PurchaseOrderLineDto {
  @IsString() @Length(1, 40) skuCode!: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() qty!: number;
  @IsOptional() @IsNumberString({ no_symbols: true }) unitCostPaise?: string;
}

export class PurchaseOrderApprovedDto {
  @IsString() @Length(1, 80) eventId!: string;
  @IsString() @Length(1, 32) locationCode!: string;
  @IsString() @Length(1, 60) poNumber!: string;
  @IsOptional() @IsUUID() vendorPartyId?: string;
  @IsOptional() @IsString() @MaxLength(120) vendorName?: string;
  @Matches(DATE) expectedOn!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines!: PurchaseOrderLineDto[];
}

// ---------------------------------------------------------------- GRNs (P5-BE-02/03)
export class CreateGrnDto {
  @IsUUID() locationId!: string;
  @IsOptional() @IsUUID() expectationId?: string;
  @IsOptional() @IsString() @MaxLength(120) vendorName?: string;
  @IsOptional() @IsString() @MaxLength(20) vehicleNo?: string;
  @IsOptional() @IsString() @MaxLength(40) docketNo?: string;
  @IsOptional() @IsUUID() receivingBinId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

class LineDetailsDto {
  @IsOptional() @IsString() @Length(1, 40) @Matches(/^[A-Za-z0-9._/-]+$/) batchNo?: string;
  @IsOptional() @Matches(DATE) expiresOn?: string;
  @IsOptional() @Matches(DATE) manufacturedOn?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) unitWeightG?: number;
  @IsOptional() @IsNumberString({ no_symbols: true }) unitCostPaise?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

/** A scan (barcode × qty scans, case / inner barcodes multiply) or a typed SKU + units. */
export class AddGrnLineDto extends LineDetailsDto {
  @IsOptional() @IsString() @Length(1, 64) barcode?: string;
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() qty?: number;
}

export class UpdateGrnLineDto extends LineDetailsDto {
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) receivedQty?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  damagePhotoIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[];
}

export class GrnDecisionDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CancelGrnDto {
  @IsString() @Length(1, 200) reason!: string;
}

export class ListGrnsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_GRN_STATUSES) status?: WmsGrnStatus;
  @IsOptional() @IsIn(['open', 'closed']) state_group?: 'open' | 'closed';
  @IsOptional() @IsUUID() expectation_id?: string;
}

export class LabelsQuery {
  @IsOptional() @IsIn(['zpl', 'html']) format?: 'zpl' | 'html';
}

// ---------------------------------------------------------------- QC (P5-BE-04)
export class QcStepResultDto {
  @IsString() @Length(1, 120) step!: string;
  @IsOptional() @IsBoolean() passed?: boolean;
  @IsOptional() @Type(() => Number) @IsNumber() value?: number;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class QcResultDto {
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) acceptedQty!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) rejectedQty!: number;
  @IsOptional() @IsString() @Length(1, 40) reasonCode?: string;
  @IsOptional() @IsIn(['damaged', 'vendor_return']) rejectedTo?: 'damaged' | 'vendor_return';
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => QcStepResultDto)
  results?: QcStepResultDto[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) sampleSize?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) photoFileIds?: string[];
  /** A QC fail can hold the whole batch everywhere at this location (task.md §7.6). */
  @IsOptional() @IsBoolean() holdBatch?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListQcQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['pending', 'done', 'all']) status?: 'pending' | 'done' | 'all';
}

// ---------------------------------------------------------------- put-away (P5-BE-05/06)
export class PutawayConditionsDto {
  @IsOptional() @IsString() @MaxLength(40) itemClass?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsBoolean() batchTracked?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) expiryWithinDays?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() minQty?: number;
  @IsOptional() @IsUUID() vendorPartyId?: string;
}

export class CreatePutawayRuleDto {
  @IsUUID() locationId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(9999) priority!: number;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PutawayConditionsDto)
  conditions?: PutawayConditionsDto;
  @IsIn(WMS_PUTAWAY_TARGETS) targetKind!: WmsPutawayTarget;
  @IsOptional() @IsUUID() targetZoneId?: string;
  @IsOptional() @IsUUID() targetBinId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePutawayRuleDto {
  @Type(() => Number) @IsInt() version!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(9999) priority?: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PutawayConditionsDto)
  conditions?: PutawayConditionsDto;
  @IsOptional() @IsIn(WMS_PUTAWAY_TARGETS) targetKind?: WmsPutawayTarget;
  @IsOptional() @IsUUID() targetZoneId?: string | null;
  @IsOptional() @IsUUID() targetBinId?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListPutawayRulesQuery {
  @IsOptional() @IsUUID() location_id?: string;
}

export class ListPutawayQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_PUTAWAY_TASK_STATUSES) status?: WmsPutawayTaskStatus;
  @IsOptional() @IsIn(['open', 'closed']) state_group?: 'open' | 'closed';
  @IsOptional() @IsUUID() grn_id?: string;
  @IsOptional() @IsIn(['me', 'unassigned']) assigned?: 'me' | 'unassigned';
  @IsOptional() @IsIn(['true']) ageing?: 'true';
}

export class AssignPutawayDto {
  /** Omit to take the task yourself. */
  @IsOptional() @IsUUID() userId?: string;
}

export class PutawayLineDto {
  @IsUUID() toBinId!: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() qty!: number;
  /** Required when the bin is not the suggested one: bin_full, damaged, wrong_zone … */
  @IsOptional() @IsString() @Length(1, 40) overrideReason?: string;
}

export class CompletePutawayDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PutawayLineDto)
  lines!: PutawayLineDto[];
  @IsOptional() @IsBoolean() forceCapacity?: boolean;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---------------------------------------------------------------- files (P5-BE-07)
export class UploadFileDto {
  @IsIn(['photo', 'document']) kind!: 'photo' | 'document';
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsString() @MaxLength(40) ownerKind?: string;
  @IsOptional() @IsString() @MaxLength(80) ownerId?: string;
}
