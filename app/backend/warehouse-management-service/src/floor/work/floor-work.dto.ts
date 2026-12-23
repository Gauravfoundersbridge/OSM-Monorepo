import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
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
import { LABEL_KINDS, LabelKind } from '../labels/labels';

/**
 * Floor task kinds (same set as `floor_task_claims.task_kind`); `pick` = a pick list (P7),
 * `pack` = an outbound order to pack and `dispatch` = a courier manifest (P8), `count` = a
 * count task and `return` = an expected return (P9).
 */
export const FLOOR_TASK_KINDS = [
  'receive',
  'qc',
  'putaway',
  'pick',
  'pack',
  'dispatch',
  'count',
  'return',
] as const;
export type FloorTaskKind = (typeof FLOOR_TASK_KINDS)[number];

export class BootstrapQuery {
  @IsOptional() @IsUUID() location_id?: string;
  /** Masters (SKUs, bins) changed after this time; omit for the full set. */
  @IsOptional() @IsISO8601() since?: string;
}

export class TasksQuery {
  @IsOptional() @IsISO8601() since?: string;
  @IsOptional() @IsIn(FLOOR_TASK_KINDS) kind?: FloorTaskKind;
}

export class ClaimDto {
  @IsIn(FLOOR_TASK_KINDS) taskKind!: FloorTaskKind;
  @IsUUID() taskId!: string;
}

export class ReleaseDto extends ClaimDto {
  @IsOptional() @IsIn(['done', 'paused', 'skipped', 'problem']) reason?: string;
}

export class HeartbeatDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) batteryPct?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) pendingEvents?: number;
  @IsOptional() @IsString() @MaxLength(40) appVersion?: string;
  @IsOptional() @IsString() @MaxLength(40) os?: string;
  @IsOptional() @IsString() @MaxLength(60) model?: string;
}

export class LookupQuery {
  @IsString() @Length(1, 200) code!: string;
}

export class PrintDto {
  @IsIn(LABEL_KINDS) kind!: LabelKind;
  /** Bin codes, SKU codes, put-away label numbers or tote codes, by kind. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9._/-]{1,64}$/, { each: true })
  codes!: string[];
  @IsOptional() @IsIn(['zpl', 'pdf']) format?: 'zpl' | 'pdf';
  @IsOptional() @IsUUID() printerId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) copies?: number;
}

export const FLOOR_EVENT_KINDS = [
  'receive.start',
  'receive.line',
  'receive.finish',
  'qc.result',
  'putaway.complete',
  'move',
  // P7-FL-01 pick flow; `taskId` is the pick list
  'pick.totes',
  'pick.confirm',
  'pick.short',
  'pick.skip',
  'pick.complete',
  // P8-FL-01 pack flow (`taskId` = the outbound order) and dispatch flow (`taskId` = the manifest)
  'pack.start',
  'pack.item',
  'pack.box',
  'pack.weight',
  'pack.photo',
  'pack.close',
  'dispatch.scan',
  'dispatch.signature',
  // P9-FL-01: `count.submit` (taskId = count task), `return.complete` (taskId = expected return, optional)
  'count.submit',
  'return.complete',
] as const;
export type FloorEventKind = (typeof FLOOR_EVENT_KINDS)[number];

export class FloorEventDto {
  /** ULID (or any 10–64 char id) made on the device; the idempotency key. */
  @IsString() @Matches(/^[A-Za-z0-9_-]{10,64}$/) clientEventId!: string;
  @IsIn(FLOOR_EVENT_KINDS) kind!: FloorEventKind;
  @IsISO8601() occurredAt!: string;
  @IsOptional() @IsIn(FLOOR_TASK_KINDS) taskKind?: FloorTaskKind;
  @IsOptional() @IsUUID() taskId?: string;
  @IsObject() payload!: Record<string, unknown>;
}

export class SyncDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => FloorEventDto)
  events!: FloorEventDto[];
  /** Task deltas since this time come back with the results. */
  @IsOptional() @IsISO8601() since?: string;
}

export class FloorUploadDto {
  @IsIn(['photo', 'signature']) kind!: 'photo' | 'signature';
  @IsOptional() @IsIn(['package', 'manifest', 'return_receipt']) ownerKind?:
    'package' | 'manifest' | 'return_receipt';
  @IsOptional() @IsUUID() ownerId?: string;
}

export class ReturnLookupFloorQuery {
  @IsString() @Length(1, 120) code!: string;
}

export class FloorOpenManifestDto {
  @IsString() @Length(1, 80) courierAccountId!: string;
}
