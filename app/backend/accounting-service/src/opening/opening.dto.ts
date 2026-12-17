import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAISE = 9_000_000_000_000_000;

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class OpeningLineDto {
  @IsUUID() accountId!: string;
  @IsInt() @Min(0) @Max(MAX_PAISE) debitPaise!: number;
  @IsInt() @Min(0) @Max(MAX_PAISE) creditPaise!: number;
  @IsOptional() @IsUUID() partyId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) docNo?: string | null;
  @IsOptional() @Matches(DATE) docDate?: string | null;
  @IsOptional() @Matches(DATE) dueDate?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
}

export class CreateOpeningDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  @IsArray()
  @ArrayMaxSize(20000)
  @ValidateNested({ each: true })
  @Type(() => OpeningLineDto)
  lines!: OpeningLineDto[];
}

export class ReplaceLinesDto {
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  @IsArray()
  @ArrayMaxSize(20000)
  @ValidateNested({ each: true })
  @Type(() => OpeningLineDto)
  lines!: OpeningLineDto[];
}

export class ImportOpeningCsvDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
  /** The CSV text (the template from GET opening-balances/template). */
  @IsString() @MaxLength(20_000_000) content!: string;
}
