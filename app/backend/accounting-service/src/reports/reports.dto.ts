import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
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

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class TrialBalanceQuery {
  @IsUUID() entityId!: string;
  @IsDateString({ strict: true }) @Matches(DATE) from!: string;
  @IsDateString({ strict: true }) @Matches(DATE) to!: string;
  @IsOptional() @IsIn(['true', 'false']) includeZero?: 'true' | 'false';
}

export class GeneralLedgerQuery {
  @IsUUID() entityId!: string;
  @IsUUID() accountId!: string;
  @IsDateString({ strict: true }) @Matches(DATE) from!: string;
  @IsDateString({ strict: true }) @Matches(DATE) to!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) pageSize = 500;
}

const PRESETS = [
  'today',
  'this_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_fy',
  'last_fy',
  'custom',
] as const;

/** Parameters every B8 report understands (Spec 3 §16 viewer); each report uses what applies. */
export class ReportQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(PRESETS) preset?: (typeof PRESETS)[number];
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) from?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) to?: string;
  @IsOptional() @IsIn(['none', 'previous_period', 'previous_year']) compare?:
    'none' | 'previous_period' | 'previous_year';
  @IsOptional() @IsIn(['total', 'month', 'quarter']) columns?: 'total' | 'month' | 'quarter';
  @IsOptional() @IsIn(['standard', 'schedule3']) format?: 'standard' | 'schedule3';
  @IsOptional() @IsIn(['true', 'false']) showZero?: 'true' | 'false';
  @IsOptional() @IsIn(['due_date', 'invoice_date']) basis?: 'due_date' | 'invoice_date';
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsUUID() accountId?: string;
  /** Profit and loss on cash basis (income and costs when paid). */
  @IsOptional() @IsIn(['accrual', 'cash']) accounting?: 'accrual' | 'cash';
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() costCentreId?: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
}

export class ReportExportQuery extends ReportQuery {
  @IsIn(['csv', 'xlsx', 'pdf']) fileFormat!: 'csv' | 'xlsx' | 'pdf';
}

const CODE = /^[a-z0-9_]{1,48}$/;

export class ReportViewDto {
  @IsUUID() entityId!: string;
  @Matches(CODE) reportCode!: string;
  @IsString() @MaxLength(80) name!: string;
  @IsObject() params!: Record<string, string>;
}

export class ReportScheduleDto extends ReportViewDto {
  @IsIn(['csv', 'xlsx', 'pdf']) fileFormat!: 'csv' | 'xlsx' | 'pdf';
  @IsIn(['weekly', 'monthly']) frequency!: 'weekly' | 'monthly';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(7) dayOfWeek?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(28) dayOfMonth?: number | null;
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  recipients!: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ReportListQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @Matches(CODE) reportCode?: string;
}
