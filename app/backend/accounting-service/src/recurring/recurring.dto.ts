import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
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
  ValidateNested,
} from 'class-validator';
import { JournalType } from '../ledger/entities/ledger.enums';
import { Frequency } from './recurrence';
import { RecurringStatus } from './recurring.entities';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAISE = Number.MAX_SAFE_INTEGER;

export class TemplateLineDto {
  @IsUUID() accountId!: string;
  @IsInt() @Min(0) @Max(MAX_PAISE) debitPaise!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) creditPaise!: number;
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() costCentreId?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsObject() dimensions?: Record<string, string>;
}

export class JournalPayloadDto {
  @IsOptional() @IsString() @MaxLength(2000) narration?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional() @IsEnum(JournalType) type?: JournalType;
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TemplateLineDto)
  lines!: TemplateLineDto[];
}

// ---------- journal templates ----------

export class CreateJournalTemplateDto extends JournalPayloadDto {
  @IsUUID() entityId!: string;
  @IsString() @MaxLength(120) name!: string;
}

export class UpdateJournalTemplateDto extends JournalPayloadDto {
  @IsInt() @Min(1) version!: number;
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AmountDto {
  @IsInt() @Min(0) @Max(MAX_PAISE) debitPaise!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) creditPaise!: number;
}

export class UseTemplateDto {
  @IsDateString({ strict: true }) @Matches(DATE) journalDate!: string;
  /** Amounts per template line, in order; needed when the template leaves amounts at 0. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AmountDto)
  amounts?: AmountDto[];
  @IsOptional() @IsString() @MaxLength(2000) narration?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsBoolean() post?: boolean;
}

export class ListTemplatesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['true', 'false']) includeInactive?: 'true' | 'false';
}

// ---------- recurring journals ----------

export class CreateRecurringJournalDto {
  @IsUUID() entityId!: string;
  @IsString() @MaxLength(120) name!: string;
  @IsEnum(Frequency) frequency!: Frequency;
  /** Repeat every N units of the frequency (Zoho "Repeat Every 2 Months"). */
  @IsOptional() @IsInt() @Min(1) @Max(36) every?: number;
  @IsDateString({ strict: true }) @Matches(DATE) startDate!: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) endDate?: string;
  @IsOptional() @IsBoolean() autoPost?: boolean;
  @ValidateNested() @Type(() => JournalPayloadDto) journal!: JournalPayloadDto;
}

export class UpdateRecurringJournalDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  /** `null` removes the end date. */
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) endDate?: string | null;
  @IsOptional() @IsBoolean() autoPost?: boolean;
  @IsOptional() @ValidateNested() @Type(() => JournalPayloadDto) journal?: JournalPayloadDto;
}

export class ListRecurringQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsEnum(RecurringStatus) status?: RecurringStatus;
}

export class RunDueDto {
  /** Run everything due up to this date (default today in India). */
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) asOf?: string;
}
