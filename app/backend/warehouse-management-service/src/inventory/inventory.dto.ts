import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsISO8601,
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
  WMS_LEDGER_REASONS,
  WMS_STOCK_STATES,
  WmsLedgerReason,
  WmsStockState,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

export class InventoryListQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() sku_id?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsIn(['true', 'false']) include_zero?: string;
  @IsOptional() @IsIn(['true', 'false']) negative_risk?: string;
  // P4-FE-01 filters (task.md §10 Stock by SKU)
  @IsOptional() @IsUUID() zone_id?: string;
  @IsOptional() @IsIn(WMS_STOCK_STATES) state?: WmsStockState;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) expiring_within?: number;
  @IsOptional() @IsIn(['true', 'false']) batch_tracked?: string;
  @IsOptional() @IsIn(['true', 'false']) zero_available?: string;
  @IsOptional() @IsIn(['true', 'false']) held?: string;
  @IsOptional() @IsIn(['A', 'B', 'C']) abc?: string;
}

export class PositionsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() sku_id?: string;
  @IsOptional() @IsUUID() bin_id?: string;
  @IsOptional() @IsUUID() zone_id?: string;
  @IsOptional() @IsUUID() batch_id?: string;
  @IsOptional() @IsIn(WMS_STOCK_STATES) state?: WmsStockState;
  @IsOptional() @IsIn(['true', 'false']) held?: string;
}

export class BatchListQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() sku_id?: string;
  @IsOptional() @IsIn(['active', 'expired', 'recalled', 'blocked']) status?: string;
  @IsOptional() @IsIn(['expired', 'lt30', '30to90', 'gt90', 'no_expiry']) bucket?: string;
  @IsOptional() @IsIn(['true', 'false']) in_stock?: string;
  /** Expires between today and today + N days (tabs ≤30 / ≤60 / ≤90, P4-FE-02). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) expiring_within?: number;
}

export class LedgerQuery {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() sku_id?: string;
  @IsOptional() @IsUUID() bin_id?: string;
  @IsOptional() @IsUUID() batch_id?: string;
  @IsOptional() @IsUUID() posting_id?: string;
  @IsOptional() @IsIn(WMS_LEDGER_REASONS) reason?: WmsLedgerReason;
  @IsOptional() @IsString() @MaxLength(80) document_id?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsString() @MaxLength(120) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50_000) limit?: number;
  @IsOptional() @IsIn(['json', 'csv']) format?: 'json' | 'csv';
}

export class AvailabilityQuery {
  /** Comma-separated SKU ids. */
  @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,199}$/i) sku_ids!: string;
  @IsOptional() @IsUUID() location_id?: string;
}

export class DashboardQuery {
  @IsOptional() @IsUUID() location_id?: string;
}

export class CreateBatchDto {
  @IsUUID() skuId!: string;
  @Matches(/^[A-Za-z0-9/_-]{1,40}$/) batchNo!: string;
  @IsOptional() @IsDateString() manufacturedOn?: string;
  @IsOptional() @IsDateString() expiresOn?: string;
  @IsOptional() @Matches(/^[0-9]+$/) unitCostPaise?: string;
}

export class ReserveDto {
  @IsUUID() locationId!: string;
  @IsUUID() skuId!: string;
  @Type(() => Number) @IsPositive() qty!: number;
  @IsIn(['order_line', 'transfer_line', 'kitting']) ownerKind!:
    'order_line' | 'transfer_line' | 'kitting';
  @IsString() @Length(1, 80) ownerId!: string;
  @IsOptional() @IsISO8601() expiresAt?: string;
}

export class ReleaseDto {
  @IsString() @Length(1, 120) reason!: string;
}

export class ListReservationsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() sku_id?: string;
  @IsOptional() @IsString() owner_id?: string;
  @IsOptional() @IsIn(['active', 'picked', 'released', 'expired', 'consumed']) status?: string;
}

export class OpeningLineDto {
  @Matches(/^[A-Z0-9-]{1,40}$/) skuCode!: string;
  @IsOptional() @Matches(/^[A-Z0-9-]{1,32}$/) binCode?: string;
  @IsOptional() @Matches(/^[A-Za-z0-9/_-]{1,40}$/) batchNo?: string;
  @IsOptional() @IsDateString() expiresOn?: string;
  @IsOptional() @IsDateString() manufacturedOn?: string;
  @IsOptional()
  @IsIn(['available', 'received', 'qc_hold', 'damaged', 'returned'])
  state?: WmsStockState;
  @Type(() => Number) @IsPositive() qty!: number;
  @Matches(/^[0-9]+$/) unitCostPaise!: string;
}

/** Opening balance / stock import (P3-BE-02): one posting, all-or-nothing. */
export class OpeningBalanceDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 80) documentId!: string;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
  @IsOptional() @IsBoolean() forceCapacity?: boolean;
  /** Validate and post inside a transaction, then roll back ("Check file" on the upload screen). */
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => OpeningLineDto)
  lines!: OpeningLineDto[];
}
