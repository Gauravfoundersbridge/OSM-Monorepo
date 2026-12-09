import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export const ENTITY_TYPES = [
  'pvt_ltd',
  'public_ltd',
  'llp',
  'partnership',
  'proprietorship',
  'opc',
] as const;

export class CreateLegalEntityDto {
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Length(1, 200) legalName!: string;
  @IsOptional() @IsIn(ENTITY_TYPES) entityType?: (typeof ENTITY_TYPES)[number];
  @IsOptional()
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'pan must look like ABCDE1234F' })
  pan?: string;
  @IsOptional()
  @Matches(/^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/, { message: 'cin is invalid' })
  cin?: string;
  /** GST state code of the registered office, two digits ("27" Maharashtra). */
  @Matches(/^(0[1-9]|[1-3][0-9]|97|99)$/, { message: 'stateCode must be a GST state code' })
  stateCode!: string;
  /** First day of the books; its fiscal year is created with 12 open periods. */
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) booksBeginDate!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) fyStartMonth?: number;
  /** Seed the D2C chart of accounts (default true). */
  @IsOptional() @IsBoolean() seedChart?: boolean;
}
