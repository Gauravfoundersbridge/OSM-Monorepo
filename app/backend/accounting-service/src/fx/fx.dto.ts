import { IsIn, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CURRENCIES } from './fx-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RATE = /^\d{1,10}(\.\d{1,8})?$/;

export class SaveRateDto {
  @IsIn(Object.keys(CURRENCIES)) currency!: string;
  @Matches(DATE) rateDate!: string;
  /** INR for one unit, e.g. "83.2512". */
  @Matches(RATE) rate!: string;
}

export class ListRatesQuery {
  @IsOptional() @IsIn(Object.keys(CURRENCIES)) currency?: string;
}

export class RevaluationQuery {
  @IsUUID() entityId!: string;
  @Matches(DATE) asOf!: string;
}

export class RunRevaluationDto {
  @IsUUID() entityId!: string;
  @Matches(DATE) asOf!: string;
  /** Closing rates by currency; default the saved rate of the day. */
  @IsOptional() @IsObject() rates?: Record<string, string>;
}

export class UndoRevaluationDto {
  @IsString() @MaxLength(500) reason!: string;
}

export class EntityOnlyQuery {
  @IsUUID() entityId!: string;
}
