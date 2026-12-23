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
  IsOptional,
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
  WMS_COUNT_FREQUENCIES,
  WMS_COUNT_LINE_STATUSES,
  WMS_COUNT_PLAN_STATUSES,
  WMS_COUNT_TASK_SOURCES,
  WMS_COUNT_TASK_STATUSES,
  WmsCountFrequency,
  WmsCountLineStatus,
  WmsCountPlanStatus,
  WmsCountTaskSource,
  WmsCountTaskStatus,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

/** DTOs for P9 cycle counts (task.md §8.5). */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CountPlanScopeDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) zoneIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) binIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) skuIds?: string[];
  @IsOptional() @IsArray() @IsIn(['A', 'B', 'C'], { each: true }) abcClasses?: ('A' | 'B' | 'C')[];
  @IsOptional() @IsBoolean() onlyWithStock?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) notCountedForDays?: number;
}

export class CountPlanScheduleDto {
  @IsIn(WMS_COUNT_FREQUENCIES) frequency!: WmsCountFrequency;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) dayOfWeek?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(28) dayOfMonth?: number;
}

export class ListCountPlansQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_COUNT_PLAN_STATUSES) status?: WmsCountPlanStatus;
}

export class CreateCountPlanDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 120) name!: string;
  @ValidateNested() @Type(() => CountPlanScopeDto) scope!: CountPlanScopeDto;
  @ValidateNested() @Type(() => CountPlanScheduleDto) schedule!: CountPlanScheduleDto;
  @IsBoolean() blind!: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tolerancePct?: number;
}

export class UpdateCountPlanDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @ValidateNested() @Type(() => CountPlanScopeDto) scope?: CountPlanScopeDto;
  @IsOptional() @ValidateNested() @Type(() => CountPlanScheduleDto) schedule?: CountPlanScheduleDto;
  @IsOptional() @IsBoolean() blind?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tolerancePct?: number;
  @IsOptional() @IsIn(WMS_COUNT_PLAN_STATUSES) status?: WmsCountPlanStatus;
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

export class ListCountTasksQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_COUNT_TASK_STATUSES) status?: WmsCountTaskStatus;
  @IsOptional() @IsIn(WMS_COUNT_TASK_SOURCES) source?: WmsCountTaskSource;
  @IsOptional() @IsUUID() plan_id?: string;
  @IsOptional() @IsIn(['me', 'unassigned']) assigned?: 'me' | 'unassigned';
  @IsOptional() @IsIn(['true']) recount?: 'true';
}

export class CreateCountTasksDto {
  @IsUUID() locationId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) binIds!: string[];
  @IsOptional() @IsBoolean() blind?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tolerancePct?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CountedLineDto {
  @IsUUID() skuId!: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsString() @Length(1, 40) @Matches(/^[A-Za-z0-9._/-]+$/) batchNo?: string;
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  countedQty!: number;
}

export class SubmitCountDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CountedLineDto)
  lines!: CountedLineDto[];
  /** The counter confirmed the bin is empty (no lines). */
  @IsOptional() @IsBoolean() emptyBin?: boolean;
  /** When the count happened (offline counts are evaluated as of this time, §7.9). */
  @IsOptional() @IsISO8601() occurredAt?: string;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class VarianceDecisionDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RejectVarianceDto {
  @IsString() @Length(1, 500) note!: string;
}

export class CancelCountTaskDto {
  @IsString() @Length(1, 200) reason!: string;
}

export class ListVariancesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_COUNT_LINE_STATUSES) status?: WmsCountLineStatus;
}

export class AccuracyQuery {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsUUID() plan_id?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}
