import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExceptionStatus } from './posting.entities';
import { Conditions, PostingTemplate } from './template';

const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,4}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class AggregateDto {
  @IsString() @MaxLength(64) kind!: string;
  @IsString() @MaxLength(128) id!: string;
}

/** Event envelope from Spec 0 §8 (snake_case, as it travels between services). */
export class EventEnvelopeDto {
  @IsUUID() id!: string;
  @Matches(EVENT_TYPE, { message: 'type must look like oms.order.invoiced' }) type!: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
  /** When present it must equal the x-organisation-id header. */
  @IsOptional() @IsUUID() organisation_id?: string;
  @IsUUID() entity_id!: string;
  @IsISO8601({ strict: true }) occurred_at!: string;
  @IsOptional() @ValidateNested() @Type(() => AggregateDto) aggregate?: AggregateDto;
  @IsObject() data!: Record<string, unknown>;
}

export class CreatePostingRuleDto {
  @IsUUID() entityId!: string;
  @Matches(EVENT_TYPE) eventType!: string;
  /** A rule with the same name and event type becomes its next version. */
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) priority?: number;
  @IsOptional() @IsObject() conditions?: Conditions;
  @IsObject() template!: PostingTemplate;
  @IsDateString({ strict: true }) @Matches(DATE) effectiveFrom!: string;
}

/** Internal: the B7 installer saves rules with the default they came from. */
export type InstallRuleInput = CreatePostingRuleDto & { defaultKey?: string };

export class ListRulesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @MaxLength(96) eventType?: string;
  @IsOptional() @IsIn(['true', 'false']) includeInactive?: 'true' | 'false';
}

export class SimulateDto {
  @IsUUID() entityId!: string;
  /** Simulate an existing rule ... */
  @IsOptional() @IsUUID() ruleId?: string;
  /** ... or a candidate template before saving it. */
  @IsOptional() @IsObject() template?: PostingTemplate;
  @IsOptional() @IsObject() conditions?: Conditions;
  /** Events to run; when absent, the last `limit` received events of the rule's type. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EventEnvelopeDto)
  events?: EventEnvelopeDto[];
  @IsOptional() @IsInt() @Min(1) @Max(500) limit?: number;
}

export class ListExceptionsQuery {
  @IsOptional() @IsIn(Object.values(ExceptionStatus)) status?: ExceptionStatus;
  @IsOptional() @IsUUID() entityId?: string;
  @IsOptional() @IsString() @MaxLength(96) eventType?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
}

export class ReplayExceptionDto {
  /** Post on this date instead (e.g. the first open period after a locked one). */
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) postingDate?: string;
}

export class IgnoreExceptionDto {
  @IsString() @MaxLength(500) reason!: string;
}
