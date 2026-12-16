import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MessageChannel } from './messaging.entities';
import { TEMPLATE_KEYS, TemplateKey } from './templates';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const CHANNELS: MessageChannel[] = ['email', 'whatsapp'];

export class StatementQuery {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) from!: string;
  @Matches(DATE, DATE_MSG) to!: string;
}

export class DraftQuery {
  @IsUUID() entityId!: string;
  @IsIn(CHANNELS) channel!: MessageChannel;
  @IsIn(TEMPLATE_KEYS) documentKind!: TemplateKey;
  /** The document; for a statement, the customer. */
  @IsUUID() documentId!: string;
  @IsOptional() @Matches(DATE, DATE_MSG) periodFrom?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) periodTo?: string;
}

export class SendMessageDto extends DraftQuery {
  /** Default: the customer's email (or phone for WhatsApp). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  to?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  cc?: string[];
  /** Default: the template's, filled in. */
  @IsOptional() @IsString() @Length(1, 300) subject?: string;
  @IsOptional() @IsString() @Length(1, 10_000) body?: string;
  @IsOptional() @IsBoolean() attachPdf?: boolean;
}

export class ListMessagesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() documentId?: string;
  @IsOptional() @IsIn(['queued', 'sent', 'failed']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class SaveTemplateDto {
  @IsUUID() entityId!: string;
  @IsString() @Length(1, 300) subject!: string;
  @IsString() @Length(1, 10_000) body!: string;
}

export class CreateReminderRuleDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  /** Days after the due date; negative = before it, 0 = on it. */
  @IsInt() @Min(-60) @Max(365) daysOffset!: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateReminderRuleDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsInt() @Min(-60) @Max(365) daysOffset?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class RunRemindersDto {
  @IsUUID() entityId!: string;
  /** Default: today. */
  @IsOptional() @Matches(DATE, DATE_MSG) asOf?: string;
}

export class StopRemindersDto {
  @IsString() @Length(3, 300) reason!: string;
}

export class ExportQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
}

export class ImportDto {
  @IsUUID() entityId!: string;
  /** The CSV file's text (UTF-8), at most 1 MB. */
  @IsString() @MaxLength(1_100_000) csv!: string;
  /** False: only check and report every row (nothing saved). */
  @IsBoolean() commit!: boolean;
  /** Save the good rows even when some have problems. */
  @IsOptional() @IsBoolean() skipInvalid?: boolean;
}
