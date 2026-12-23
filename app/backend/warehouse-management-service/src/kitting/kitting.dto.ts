import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  WMS_KITTING_KINDS,
  WMS_KITTING_STATUSES,
  WmsKittingKind,
  WmsKittingStatus,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

/** DTOs for P9 kitting (task.md §8.5). */

export class ListKittingQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_KITTING_KINDS) kind?: WmsKittingKind;
  @IsOptional() @IsIn(WMS_KITTING_STATUSES) status?: WmsKittingStatus;
}

export class BundlesQuery {
  @IsUUID() location_id!: string;
}

export class CreateKittingDto {
  @IsUUID() locationId!: string;
  @IsIn(WMS_KITTING_KINDS) kind!: WmsKittingKind;
  @IsUUID() bundleSkuId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) qty!: number;
  /** Build: where the kits go. Break: where the components go. */
  @IsUUID() outputBinId!: string;
  /** Break: the bin holding the bundles. */
  @IsOptional() @IsUUID() sourceBinId?: string;
  /** Labour per kit, in paise. */
  @IsOptional() @IsNumberString({ no_symbols: true }) labourCostPaise?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ExecuteKittingDto {
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class CancelKittingDto {
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}
