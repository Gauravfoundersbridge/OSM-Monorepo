import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class BalanceQuery {
  @IsUUID() entityId!: string;
  /** Account id, code or system key (`marketplace_receivable.amazon`). */
  @IsString() @MaxLength(64) account!: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) asOf?: string;
  @IsOptional() @IsIn(['true', 'false']) includeSubAccounts?: 'true' | 'false';
}

export class OpenItemsQuery extends BalanceQuery {
  @IsOptional() @IsString() @MaxLength(32) subLedgerKind?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize = 100;
}
