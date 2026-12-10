import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
  ValidateNested,
} from 'class-validator';
import { WMS_BIN_STATUSES, WmsBinStatus } from '@oms/shared-types';
import { ListQueryDto } from '../../common/pagination/list-query';

const BIN_CODE = /^[A-Z0-9-]{1,32}$/;

export class ListBinsQuery extends ListQueryDto {
  @IsUUID() location_id!: string;
  @IsOptional() @IsUUID() zone_id?: string;
  @IsOptional() @IsString() @MaxLength(8) aisle?: string;
  @IsOptional() @IsString() @MaxLength(8) rack?: string;
  @IsOptional() @IsString() @MaxLength(8) shelf?: string;
  @IsOptional() @IsUUID() bin_type_id?: string;
  @IsOptional() @IsIn(WMS_BIN_STATUSES) status?: WmsBinStatus;
  @IsOptional() @IsIn(['true', 'false']) pickable?: 'true' | 'false';
  /** Utilisation band: empty, lt80, 80to99, full (≥100), over (>100). */
  @IsOptional() @IsIn(['empty', 'lt80', '80to99', 'full', 'over']) util?: string;
  @IsOptional() @IsIn(['true', 'false']) has_stock?: 'true' | 'false';
}

export class BinFields {
  @IsOptional() @IsString() @MaxLength(8) aisle?: string;
  @IsOptional() @IsString() @MaxLength(8) rack?: string;
  @IsOptional() @IsString() @MaxLength(8) shelf?: string;
  @IsOptional() @IsString() @MaxLength(8) position?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickSequence?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) capacityUnits?: number;
  @IsOptional() @Matches(/^[1-9][0-9]*$/) capacityVolumeCm3?: string;
  @IsOptional() @Matches(/^[1-9][0-9]*$/) capacityWeightG?: string;
  @IsOptional() @IsIn(['ambient', 'cool', 'cold', 'frozen']) temperatureClass?:
    'ambient' | 'cool' | 'cold' | 'frozen';
  @IsOptional() @IsArray() @IsString({ each: true }) allowedItemClasses?: string[];
  @IsOptional() @IsBoolean() isPickable?: boolean;
  @IsOptional() @IsBoolean() isReceivable?: boolean;
  @IsOptional() @IsBoolean() mixedSkuAllowed?: boolean;
  @IsOptional() @IsBoolean() mixedBatchAllowed?: boolean;
  @IsOptional() @IsUUID() fixedSkuId?: string;
}

export class CreateBinDto extends BinFields {
  @IsUUID() locationId!: string;
  @IsUUID() zoneId!: string;
  @IsUUID() binTypeId!: string;
  @Matches(BIN_CODE, { message: 'code must be 1-32 of A-Z, 0-9, -' }) code!: string;
  @IsOptional() @Matches(BIN_CODE) barcode?: string;
}

export class UpdateBinDto extends BinFields {
  @IsInt() version!: number;
  @IsOptional() @IsUUID() binTypeId?: string;
}

export class BlockBinDto {
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class NumRange {
  @Type(() => Number) @IsInt() @Min(1) @Max(99) from!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(99) to!: number;
}

class LetterRange {
  @Matches(/^[A-Z]$/) from!: string;
  @Matches(/^[A-Z]$/) to!: string;
}

export class BulkCreateBinsDto {
  @IsUUID() locationId!: string;
  @IsUUID() zoneId!: string;
  @IsUUID() binTypeId!: string;
  /** Code prefix; defaults to the zone code without dashes. */
  @IsOptional() @Matches(/^[A-Z0-9]{1,8}$/) prefix?: string;
  @ValidateNested() @Type(() => NumRange) aisles!: NumRange;
  @ValidateNested() @Type(() => NumRange) racks!: NumRange;
  @ValidateNested() @Type(() => LetterRange) shelves!: LetterRange;
  @ValidateNested() @Type(() => NumRange) bins!: NumRange;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) startSequence?: number;
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsBoolean() isPickable?: boolean;
  @IsOptional() @IsBoolean() isReceivable?: boolean;
  @IsOptional() @IsBoolean() mixedSkuAllowed?: boolean;
  @IsOptional() @IsBoolean() mixedBatchAllowed?: boolean;
}

export class ImportBinsDto {
  @IsUUID() locationId!: string;
  @IsString() @MaxLength(2_000_000) csv!: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class BinLabelsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @IsUUID('all', { each: true }) binIds!: string[];
  @IsIn(['zpl', 'html']) format!: 'zpl' | 'html';
}
