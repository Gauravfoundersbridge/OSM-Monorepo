import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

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
