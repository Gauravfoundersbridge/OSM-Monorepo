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
  WMS_ALLOCATION_METHODS,
  WMS_CONSUMED_OMS_ORDER_EVENTS,
  WMS_CONSUMED_OMS_SHIPMENT_EVENTS,
  WMS_OUTBOUND_ORDER_STATUSES,
  WMS_PICKLIST_KINDS,
  WMS_PICKLIST_STATUSES,
  WMS_STOCK_CHECKS,
  WMS_WAVE_PICK_MODES,
  WMS_WAVE_STATUSES,
  WmsAllocationMethod,
  WmsConsumedOmsOrderEvent,
  WmsOutboundOrderStatus,
  WmsPicklistKind,
  WmsPicklistStatus,
  WmsStockCheck,
  WmsWavePickMode,
  WmsWaveStatus,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

const qty = () => (target: object, key: string) => {
  Type(() => Number)(target, key);
  IsNumber({ maxDecimalPlaces: 3 })(target, key);
  IsPositive()(target, key);
};

// ---------------------------------------------------------------- ready list (P7-BE-01)
export class ListReadyQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  /** Default `ready`; `all` lists every status. */
  @IsOptional() @IsIn([...WMS_OUTBOUND_ORDER_STATUSES, 'all']) status?:
    WmsOutboundOrderStatus | 'all';
  @IsOptional() @IsString() @MaxLength(80) courier_account_id?: string;
  @IsOptional() @IsString() @MaxLength(80) channel_id?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(720) cutoff_within_hours?: number;
  @IsOptional() @IsIn(['single', 'multi']) line_mode?: 'single' | 'multi';
  @IsOptional() @IsIn(WMS_STOCK_CHECKS) stock?: WmsStockCheck;
  @IsOptional() @IsUUID() wave_id?: string;
}

export class ReturnToOmsDto {
  /** Reason code of kind `return_to_oms`. */
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---------------------------------------------------------------- rules + totes
export class WaveRuleConditionsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(720) cutoffWithinHours?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) courierAccountIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) channelIds?: string[];
  @IsOptional() @IsBoolean() priorityOnly?: boolean;
  @IsOptional() @IsIn(['single', 'multi', 'any']) lineMode?: 'single' | 'multi' | 'any';
}

export class WaveRuleOutcomeDto {
  @IsOptional() @IsIn(WMS_WAVE_PICK_MODES) pickMode?: WmsWavePickMode;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) maxOrders?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20000) maxLines?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(48) clusterSize?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2) @Max(500) batchMaxOrders?: number;
}

/** Ad-hoc criteria for preview / create; values override the chosen rule's. */
export class WaveCriteriaDto extends WaveRuleConditionsDto {
  @IsOptional() @IsIn(WMS_WAVE_PICK_MODES) pickMode?: WmsWavePickMode;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) maxOrders?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20000) maxLines?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(48) clusterSize?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2) @Max(500) batchMaxOrders?: number;
}

export class CreateWaveRuleDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 80) name!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) priority!: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => WaveRuleConditionsDto)
  conditions?: WaveRuleConditionsDto;
  @IsOptional() @ValidateNested() @Type(() => WaveRuleOutcomeDto) outcome?: WaveRuleOutcomeDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateWaveRuleDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) priority?: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => WaveRuleConditionsDto)
  conditions?: WaveRuleConditionsDto;
  @IsOptional() @ValidateNested() @Type(() => WaveRuleOutcomeDto) outcome?: WaveRuleOutcomeDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

export class PickStrategyConditionsDto {
  @IsOptional() @IsString() @MaxLength(40) itemClass?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsBoolean() expiryTracked?: boolean;
}

export class PickStrategyOutcomeDto {
  @IsIn(WMS_ALLOCATION_METHODS) allocation!: WmsAllocationMethod;
}

export class CreatePickStrategyDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 80) name!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) priority!: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => PickStrategyConditionsDto)
  conditions?: PickStrategyConditionsDto;
  @ValidateNested() @Type(() => PickStrategyOutcomeDto) outcome!: PickStrategyOutcomeDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePickStrategyDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) priority?: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => PickStrategyConditionsDto)
  conditions?: PickStrategyConditionsDto;
  @IsOptional()
  @ValidateNested()
  @Type(() => PickStrategyOutcomeDto)
  outcome?: PickStrategyOutcomeDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

export class ListRulesQuery {
  @IsOptional() @IsUUID() location_id?: string;
}

export class CreateTotesDto {
  @IsUUID() locationId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Matches(/^[A-Z0-9-]{1,32}$/, { each: true })
  codes!: string[];
}

export class ListTotesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['available', 'in_use', 'inactive']) status?: string;
}

// ---------------------------------------------------------------- waves (P7-BE-02)
export class WaveRequestDto {
  @IsUUID() locationId!: string;
  /** Wave rule to start from (its conditions and outcome); `criteria` overrides it. */
  @IsOptional() @IsUUID() ruleId?: string;
  @IsOptional() @ValidateNested() @Type(() => WaveCriteriaDto) criteria?: WaveCriteriaDto;
  /** Hand-picked ready orders (OMS order ids); criteria still apply as filters and caps. */
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsString({ each: true }) orderIds?: string[];
}

export class ListWavesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_WAVE_STATUSES) status?: WmsWaveStatus;
}

export class CancelWaveDto {
  @IsString() @Length(1, 200) reason!: string;
}

// ---------------------------------------------------------------- pick lists (P7-BE-03)
export class ListPicklistsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() wave_id?: string;
  @IsOptional() @IsIn(WMS_PICKLIST_STATUSES) status?: WmsPicklistStatus;
  @IsOptional() @IsIn(['open', 'closed']) state_group?: 'open' | 'closed';
  @IsOptional() @IsIn(WMS_PICKLIST_KINDS) kind?: WmsPicklistKind;
  @IsOptional() @IsIn(['me', 'unassigned']) assigned?: 'me' | 'unassigned';
}

export class AssignPicklistDto {
  /** Omit to take the list yourself. */
  @IsOptional() @IsUUID() userId?: string;
}

export class PicklistTotesDto {
  /** Tote codes in slot order (cluster: slot 1 = first code). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(48)
  @Matches(/^[A-Z0-9-]{1,32}$/, { each: true })
  toteCodes!: string[];
}

export class ConfirmPickDto {
  /** The line being picked; omit to fill every open line for this bin + SKU in path order. */
  @IsOptional() @IsUUID() lineId?: string;
  /** Scanned bin: id or code / barcode. */
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @IsString() @Length(1, 64) binCode?: string;
  /** Scanned item: SKU id, or a unit barcode / SKU code. */
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsString() @Length(1, 64) barcode?: string;
  /** Scanned batch (batch-tracked SKUs). */
  @IsOptional() @IsUUID() batchId?: string;
  @qty() qty!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(48) toteSlot?: number;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
  @IsOptional() @IsDateString() occurredAt?: string;
}

export class ShortPickDto {
  /** Reason code of kind `short_pick` (not_found, damaged_at_pick, …). */
  @IsString() @Length(1, 40) reasonCode!: string;
  /** Units short; defaults to everything still open on the line. */
  @IsOptional() @qty() qty?: number;
  /** Take the offered alternative bin instead of recording the short. */
  @IsOptional() @IsUUID() alternativeBinId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class ListCountTasksQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['open', 'in_progress', 'submitted', 'cancelled']) status?: string;
  @IsOptional() @IsIn(['short_pick', 'manual', 'plan']) source?: string;
}

// ---------------------------------------------------------------- OMS stub (P7-INT-01)
export class OmsEventDto {
  /** Event id; consumers de-duplicate on it. Generated when omitted. */
  @IsOptional() @IsString() @Length(1, 80) id?: string;
  @IsIn([...WMS_CONSUMED_OMS_ORDER_EVENTS, ...WMS_CONSUMED_OMS_SHIPMENT_EVENTS])
  type!: WmsConsumedOmsOrderEvent | (typeof WMS_CONSUMED_OMS_SHIPMENT_EVENTS)[number];
  @IsOptional() @IsDateString() occurredAt?: string;
  @IsObject() data!: Record<string, unknown>;
}

export class StubOrdersDto {
  @IsUUID() locationId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(2000) count!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) maxLines?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) maxQty?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) courierAccountIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) channelIds?: string[];
  /** Cut-offs are spread from now to this many hours ahead. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(72) cutoffWithinHours?: number;
  /** Only these SKUs (default: any SKU with stock to promise). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) skuIds?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) minShelfLifeDays?: number;
  /** Deterministic generator seed. */
  @IsOptional() @Type(() => Number) @IsInt() seed?: number;
  @IsOptional() @IsString() @Matches(/^[A-Z0-9-]{1,20}$/) prefix?: string;
  /**
   * P8: every `bundleEvery`-th order also gets one line of a bundle SKU from `bundleSkuIds`
   * (OMS reserves its components under that order line; WMS explodes it on allocation).
   */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) bundleSkuIds?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) bundleEvery?: number;
}
