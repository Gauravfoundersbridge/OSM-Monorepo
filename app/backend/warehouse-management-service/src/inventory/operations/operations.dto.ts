import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import {
  WMS_ADJUSTMENT_KINDS,
  WMS_ADJUSTMENT_STATUSES,
  WMS_BATCH_ACTIONS,
  WMS_HOLD_SCOPES,
  WMS_MOVE_TASK_KINDS,
  WMS_MOVE_TASK_STATUSES,
  WmsAdjustmentKind,
  WmsAdjustmentStatus,
  WmsBatchAction,
  WmsHoldScope,
  WmsMoveTaskKind,
  WmsMoveTaskStatus,
  WmsStockState,
} from '@oms/shared-types';
import { ListQueryDto } from '../../common/pagination/list-query';
import { ADJUSTABLE_STATES } from './adjustment-rules';

const MOVABLE_STATES = ['available', 'received', 'qc_hold', 'returned', 'damaged'] as const;

// ---------------------------------------------------------------- holds (P4-BE-01)
export class CreateHoldDto {
  @IsUUID() locationId!: string;
  @IsIn(WMS_HOLD_SCOPES) scopeKind!: WmsHoldScope;
  @IsUUID() scopeId!: string;
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ReleaseHoldDto {
  @IsString() @Length(1, 200) reason!: string;
}

export class ListHoldsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_HOLD_SCOPES) scope_kind?: WmsHoldScope;
  @IsOptional() @IsIn(['active', 'released', 'all']) status?: 'active' | 'released' | 'all';
}

// ---------------------------------------------------------------- adjustments (P4-BE-02)
export class AdjustmentLineDto {
  @IsUUID() skuId!: string;
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @IsUUID() toBinId?: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsIn(ADJUSTABLE_STATES) state?: WmsStockState;
  @Type(() => Number) @IsNumber() @NotEquals(0) qtyDelta!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CreateAdjustmentDto {
  @IsUUID() locationId!: string;
  @IsIn(WMS_ADJUSTMENT_KINDS) kind!: WmsAdjustmentKind;
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  lines!: AdjustmentLineDto[];
}

export class UpdateAdjustmentDto {
  @Type(() => Number) @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 40) reasonCode?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  lines?: AdjustmentLineDto[];
}

export class AdjustmentDecisionDto {
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListAdjustmentsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_ADJUSTMENT_STATUSES) status?: WmsAdjustmentStatus;
  @IsOptional() @IsIn(WMS_ADJUSTMENT_KINDS) kind?: WmsAdjustmentKind;
  /** Only adjustments the acting user can approve now (approval inbox). */
  @IsOptional() @IsIn(['true', 'false']) inbox?: string;
}

// ---------------------------------------------------------------- moves (P4-BE-03)
export class CreateMoveDto {
  @IsUUID() locationId!: string;
  @IsUUID() skuId!: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsUUID() fromBinId!: string;
  @IsUUID() toBinId!: string;
  @Type(() => Number) @IsPositive() qty!: number;
  @IsOptional() @IsIn(MOVABLE_STATES) state?: WmsStockState;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  /** Supervisor direct move: create and execute in one step (needs wms.stock.adjust). */
  @IsOptional() @IsBoolean() executeNow?: boolean;
  @IsOptional() @IsUUID() assignedTo?: string;
}

export class ExecuteMoveDto {
  /** Moved quantity when less than planned (the rest is cancelled). */
  @IsOptional() @Type(() => Number) @IsPositive() qty?: number;
  /** Put into a different bin than planned. */
  @IsOptional() @IsUUID() toBinId?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsBoolean() forceCapacity?: boolean;
}

export class CancelMoveDto {
  @IsString() @Length(1, 200) reason!: string;
}

export class ListMovesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_MOVE_TASK_KINDS) kind?: WmsMoveTaskKind;
  @IsOptional() @IsIn(WMS_MOVE_TASK_STATUSES) status?: WmsMoveTaskStatus;
  @IsOptional() @IsIn(['open', 'closed']) state_group?: 'open' | 'closed';
  @IsOptional() @IsUUID() sku_id?: string;
}

// ---------------------------------------------------------------- replenishment (P4-BE-04)
export class CreateReplenishmentRuleDto {
  @IsUUID() locationId!: string;
  @IsUUID() binId!: string;
  @IsUUID() skuId!: string;
  @Type(() => Number) @IsNumber() @Min(0) minQty!: number;
  @Type(() => Number) @IsPositive() maxQty!: number;
}

export class UpdateReplenishmentRuleDto {
  @Type(() => Number) @IsInt() version!: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minQty?: number;
  @IsOptional() @Type(() => Number) @IsPositive() maxQty?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListRulesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['true', 'false']) below_min?: string;
}

export class GenerateReplenishmentDto {
  @IsUUID() locationId!: string;
}

// ---------------------------------------------------------------- batch control (P4-BE-05)
export class BatchActionDto {
  @IsIn(WMS_BATCH_ACTIONS) action!: WmsBatchAction;
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class SweepDto {
  /** Only sweep these batches (default: every expired / recalled batch). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) batchIds?: string[];
}

// ---------------------------------------------------------------- stock by bin (P4-FE-02)
export class StockByBinQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() zone_id?: string;
  @IsOptional() @IsIn(['true', 'false']) has_stock?: string;
  @IsOptional() @IsIn(['active', 'blocked', 'full']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) min_utilisation?: number;
}
