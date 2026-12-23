import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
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
  WMS_CONSUMED_OMS_RETURN_EVENTS,
  WMS_EXPECTED_RETURN_STATUSES,
  WMS_RETURN_DISPOSITIONS,
  WMS_RETURN_GRADES,
  WMS_RETURN_RECEIPT_STATUSES,
  WMS_RETURN_SOURCE_KINDS,
  WmsConsumedOmsReturnEvent,
  WmsExpectedReturnStatus,
  WmsReturnDisposition,
  WmsReturnGrade,
  WmsReturnReceiptStatus,
  WmsReturnSourceKind,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

/** DTOs for P9 returns and RTO (task.md §8.5). */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListExpectedReturnsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_EXPECTED_RETURN_STATUSES) status?: WmsExpectedReturnStatus;
  @IsOptional() @IsIn(['return', 'rto']) kind?: 'return' | 'rto';
}

export class ReturnLookupQuery {
  @IsOptional() @IsUUID() location_id?: string;
  @IsString() @Length(1, 120) code!: string;
}

export class ListReceiptsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_RETURN_RECEIPT_STATUSES) status?: WmsReturnReceiptStatus;
  @IsOptional() @IsIn(WMS_RETURN_SOURCE_KINDS) source_kind?: WmsReturnSourceKind;
  @IsOptional() @IsIn(['true']) exception?: 'true';
}

export class ListReturnItemsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['received', 'graded']) status?: 'received' | 'graded';
  @IsOptional() @IsIn(WMS_RETURN_GRADES) grade?: WmsReturnGrade;
  @IsOptional() @IsIn(WMS_RETURN_DISPOSITIONS) disposition?: WmsReturnDisposition;
}

export class CreateReturnReceiptDto {
  @IsUUID() locationId!: string;
  @IsOptional() @IsUUID() expectedReturnId?: string;
  /** AWB, OMS order id / number or OMS return id. */
  @IsOptional() @IsString() @Length(1, 120) code?: string;
  @IsOptional() @IsIn(WMS_RETURN_SOURCE_KINDS) sourceKind?: WmsReturnSourceKind;
  @IsOptional() @IsString() @MaxLength(80) awb?: string;
  @IsOptional() @IsString() @MaxLength(80) orderId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class AddReturnItemDto {
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsString() @Length(1, 64) barcode?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() @Max(100_000) qty!: number;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsString() @Length(1, 40) @Matches(/^[A-Za-z0-9._/-]+$/) batchNo?: string;
  @IsOptional() @Matches(DATE) expiresOn?: string;
  @IsOptional() @IsString() @MaxLength(80) orderLineId?: string;
  @IsOptional() @IsString() @MaxLength(60) reasonCode?: string;
  @IsOptional() @IsBoolean() missing?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class GradeItemDto {
  @IsUUID() itemId!: string;
  @IsIn(WMS_RETURN_GRADES) grade!: WmsReturnGrade;
  @IsOptional() @IsString() @MaxLength(60) reasonCode?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) photoFileIds?: string[];
  @IsOptional() @IsUUID() toBinId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class GradeReceiptDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => GradeItemDto)
  items!: GradeItemDto[];
}

export class ReceiptActionDto {
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class CancelReceiptDto {
  @IsString() @Length(1, 200) reason!: string;
}

/** One unit group in the floor's single-pass return (`return.complete`). */
export class CompleteReturnItemDto extends AddReturnItemDto {
  @IsIn(WMS_RETURN_GRADES) grade!: WmsReturnGrade;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) photoFileIds?: string[];
  @IsOptional() @IsUUID() toBinId?: string;
}

export class CompleteReturnDto {
  @IsOptional() @IsUUID() expectedReturnId?: string;
  @IsOptional() @IsString() @Length(1, 120) code?: string;
  @IsOptional() @IsIn(WMS_RETURN_SOURCE_KINDS) sourceKind?: WmsReturnSourceKind;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CompleteReturnItemDto)
  items!: CompleteReturnItemDto[];
}

// ---------------------------------------------------------------- OMS integration (stubbed transport)
class OmsReturnLineDto {
  @IsString() @Length(1, 80) orderLineId!: string;
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsString() @MaxLength(80) skuCode?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() qty!: number;
}

class OmsReturnDataDto {
  @IsOptional() @IsString() @MaxLength(80) returnId?: string;
  @IsOptional() @IsString() @MaxLength(80) shipmentId?: string;
  @IsString() @Length(1, 80) orderId!: string;
  @IsOptional() @IsString() @MaxLength(80) orderNo?: string;
  @IsOptional() @IsString() @MaxLength(80) awb?: string;
  @IsOptional() @IsString() @MaxLength(80) courierAccountId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @Matches(DATE) expectedOn?: string;
  @IsOptional() @IsString() @MaxLength(60) reasonCode?: string;
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OmsReturnLineDto)
  lines!: OmsReturnLineDto[];
}

export class OmsReturnEventDto {
  @IsString() @Length(1, 120) eventId!: string;
  @IsIn(WMS_CONSUMED_OMS_RETURN_EVENTS) eventType!: WmsConsumedOmsReturnEvent;
  @IsOptional() @IsISO8601() occurredAt?: string;
  @IsObject() @ValidateNested() @Type(() => OmsReturnDataDto) data!: OmsReturnDataDto;
}

export class StubReturnsDto {
  @IsUUID() locationId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(200) returns?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(200) rtos?: number;
}
