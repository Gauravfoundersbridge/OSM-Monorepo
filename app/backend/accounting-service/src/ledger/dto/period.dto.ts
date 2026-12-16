import { IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class EntityQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() fiscalYearId?: string;
}

export class CreateFiscalYearDto {
  @IsUUID() entityId!: string;
  /** Any date inside the fiscal year to create. */
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) containing!: string;
}

export class PeriodActionDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ReopenPeriodDto {
  @IsString() @MaxLength(500) reason!: string;
}
