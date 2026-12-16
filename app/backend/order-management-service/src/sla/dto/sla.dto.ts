import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SLA_KINDS, SlaKind } from '@oms/oms-domain';
import { SLA_BREACH_REASONS, SlaBreachReason } from '../sla-breach-reasons';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** One row of `PUT /sla-definitions`. */
export class SlaDefinitionInputDto {
  @IsOptional() @IsString() @MaxLength(32) channel?: string | null;
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsIn(SLA_KINDS) kind!: SlaKind;
  @IsInt() @Min(1) @Max(2160) hours!: number;
  @IsOptional() @IsBoolean() businessHoursOnly?: boolean;
}

/** `PUT /locations/:id/calendar`. Business hours: `{ mon: ['09:00','19:00'], …, sun: null }`. */
export class LocationCalendarDto {
  @IsString() @MaxLength(64) timezone!: string;
  @IsObject() businessHours!: Record<string, [string, string] | null>;
  @IsArray()
  @ArrayMaxSize(366)
  @ArrayUnique()
  @IsDateString({ strict: true }, { each: true })
  holidays!: string[];
  @IsOptional() @IsInt() @Min(0) @Max(10_000) priority?: number;
}

/** One row of `PUT /locations/:id/cutoffs`. */
export class LocationCutoffInputDto {
  @IsOptional() @IsUUID() courierAccountId?: string | null;
  @Matches(TIME, { message: 'cutoffTime must be HH:mm (24-hour)' }) cutoffTime!: string;
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  days!: number[];
}

export const BREACH_STATUSES = ['open', 'resolved', 'all'] as const;

/** `GET /sla/breaches`. */
export class ListBreachesQuery {
  @IsOptional() @IsIn(SLA_KINDS) kind?: SlaKind;
  @IsOptional() @IsIn(BREACH_STATUSES) status?: (typeof BREACH_STATUSES)[number];
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
  @IsOptional() @IsString() @MaxLength(512) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

/** `POST /sla/breaches/:id/resolve`. */
export class ResolveBreachDto {
  @IsIn(SLA_BREACH_REASONS) reasonCode!: SlaBreachReason;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** `GET /sla/summary`. Default range: last 30 days by order date. */
export const SLA_SUMMARY_GROUPS = ['channel', 'location', 'courier'] as const;
export type SlaSummaryGroup = (typeof SLA_SUMMARY_GROUPS)[number];

export class SlaSummaryQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Adds `performance.groups`: one row per channel, ship-from location or courier. */
  @IsOptional() @IsIn(SLA_SUMMARY_GROUPS) groupBy?: SlaSummaryGroup;
}
