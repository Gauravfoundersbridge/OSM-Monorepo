import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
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
import { JournalSource, JournalStatus, JournalType } from '../entities/ledger.enums';

const MAX_PAISE = Number.MAX_SAFE_INTEGER;

export class JournalLineDto {
  @IsUUID() accountId!: string;
  @IsInt() @Min(0) @Max(MAX_PAISE) debitPaise!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) creditPaise!: number;
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() costCentreId?: string;
  @IsOptional() @IsString() @MaxLength(32) subLedgerKind?: string;
  @IsOptional() @IsString() @MaxLength(128) subLedgerId?: string;
  @IsOptional() @IsObject() dimensions?: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
}

export class CreateJournalDto {
  @IsUUID() entityId!: string;
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) journalDate!: string;
  @IsOptional() @IsString() @MaxLength(2000) narration?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional() @IsEnum(JournalType) type?: JournalType;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @Matches(/^\d{1,10}(\.\d{1,8})?$/) exchangeRate?: string;
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines!: JournalLineDto[];
  /** Save and post in one call. */
  @IsOptional() @IsBoolean() post?: boolean;
}

export class UpdateJournalDto extends CreateJournalDto {
  @IsInt() @Min(1) version!: number;
}

export class ReverseJournalDto {
  @IsString() @MaxLength(500) reason!: string;
  /** Defaults to the original journal's date. */
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
}

export class ListJournalsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsEnum(JournalStatus) status?: JournalStatus;
  @IsOptional() @IsEnum(JournalSource) sourceKind?: JournalSource;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() accountId?: string;
  /** Matches journal number, reference number or narration. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
}

export class CloneJournalDto {
  /** Date of the new draft; defaults to the original date. */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  journalDate?: string;
}

export class BulkJournalIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids!: string[];
}
