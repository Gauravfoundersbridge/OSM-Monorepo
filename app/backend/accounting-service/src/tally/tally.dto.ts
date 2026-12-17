import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class ImportMastersDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
  /** The XML as text… */
  @IsOptional() @IsString() @MaxLength(24_000_000) content?: string;
  /** …or the file's bytes in base64 (TallyPrime writes UTF-16). */
  @IsOptional() @IsString() @MaxLength(24_000_000) contentBase64?: string;
}

export class MappingDto {
  @IsString() @MaxLength(200) name!: string;
  @IsIn(['customer', 'vendor', 'map', 'create', 'skip'])
  action!: 'customer' | 'vendor' | 'map' | 'create' | 'skip';
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsUUID() contactId?: string | null;
  @IsOptional() @IsString() @MaxLength(32) accountType?: string | null;
}

export class MappingsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20000)
  @ValidateNested({ each: true })
  @Type(() => MappingDto)
  mappings?: MappingDto[];
}

export class ExportQuery {
  @IsUUID() entityId!: string;
  @Matches(DATE) from!: string;
  @Matches(DATE) to!: string;
  @IsOptional() @IsIn(['vouchers', 'masters']) kind?: 'vouchers' | 'masters';
}
