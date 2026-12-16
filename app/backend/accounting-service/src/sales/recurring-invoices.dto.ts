import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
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
  ValidateNested,
} from 'class-validator';
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { Frequency } from '../recurring/recurrence';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };

export class RecurringInvoiceFieldsDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string | null;
  @IsOptional() @IsEnum(Frequency) frequency?: Frequency;
  /** Repeat every N units (Zoho "Repeat Every 2 Months"). */
  @IsOptional() @IsInt() @Min(1) @Max(36) every?: number;
  @IsOptional() @Matches(DATE, DATE_MSG) startDate?: string;
  /** Empty: never ends. */
  @IsOptional() @Matches(DATE, DATE_MSG) endDate?: string | null;
  @IsOptional() @IsIn(['draft', 'post']) action?: 'draft' | 'post';
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number | null;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string | null;
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER) overallDiscountPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) customerNotes?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) terms?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];
}

export class CreateRecurringInvoiceDto extends RecurringInvoiceFieldsDto {
  @IsUUID() entityId!: string;
}

export class UpdateRecurringInvoiceDto extends RecurringInvoiceFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class ListRecurringInvoicesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['all', 'active', 'paused', 'ended']) status?:
    'all' | 'active' | 'paused' | 'ended';
  @IsOptional() @IsUUID() customerId?: string;
}
