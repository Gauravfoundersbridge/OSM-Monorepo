import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  WMS_MANIFEST_STATUSES,
  WMS_PACKAGE_STATUSES,
  WMS_WEIGHT_SOURCES,
  WmsManifestStatus,
  WmsPackageStatus,
  WmsWeightSource,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

/** DTOs for P8 packing, unpack, manifests and dispatch (task.md §8.4). */

const clientEventId = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsString()(target, key);
  Length(1, 80)(target, key);
};

// ---------------------------------------------------------------- pack queue and packages
export class ListPackQueueQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['picked', 'packing']) status?: 'picked' | 'packing';
  @IsOptional() @IsString() @MaxLength(80) courier_account_id?: string;
}

export class ListPackagesQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_PACKAGE_STATUSES) status?: WmsPackageStatus;
  @IsOptional() @IsString() @MaxLength(80) courier_account_id?: string;
  @IsOptional() @IsIn(['required']) unpack?: 'required';
  @IsOptional() @IsIn(['true']) exception?: 'true';
  @IsOptional() @IsUUID() manifest_id?: string;
}

export class LocationQuery {
  @IsOptional() @IsUUID() location_id?: string;
}

export class CreatePackageDto {
  /** OMS order id or outbound order uuid. */
  @IsString() @Length(1, 80) orderId!: string;
  @IsOptional() @IsUUID() stationId?: string;
  @IsOptional() @IsUUID() boxPresetId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) lengthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) widthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) heightMm?: number;
  @clientEventId() clientEventId?: string;
}

export class PackItemDto {
  /** Scanned unit / inner / case barcode (GS1 accepted), or a SKU code. */
  @IsOptional() @IsString() @Length(1, 200) barcode?: string;
  @IsOptional() @IsUUID() skuId?: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsString() @Length(1, 60) batchNo?: string;
  /** Scans of this barcode (default 1); multiplied by the barcode's pack size. */
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() qty?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  serials?: string[];
  @IsOptional() @IsString() @Length(1, 80) orderLineId?: string;
  @clientEventId() clientEventId?: string;
}

export class PackageBoxDto {
  @IsOptional() @IsUUID() boxPresetId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) lengthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) widthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) heightMm?: number;
}

export class PackageWeightDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(200_000) weightG!: number;
  @IsIn(WMS_WEIGHT_SOURCES) source!: WmsWeightSource;
  @IsOptional() @IsUUID() scaleId?: string;
  @clientEventId() clientEventId?: string;
}

export class OverrideWeightDto {
  /** Reason code of kind `override` (e.g. `weight_mismatch_ok`). */
  @IsString() @Length(1, 40) reasonCode!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class PackagePhotoDto {
  @IsUUID() fileId!: string;
}

export class PackageLabelDto {
  @IsOptional() @IsIn(['zpl', 'pdf']) format?: 'zpl' | 'pdf';
  @IsOptional() @IsUUID() printerId?: string;
}

export class ClosePackageDto {
  /** The AWB scanned off the printed label; must match. */
  @IsOptional() @IsString() @Length(1, 80) awb?: string;
  @clientEventId() clientEventId?: string;
}

export class UnpackDto {
  @IsString() @Length(3, 500) reason!: string;
  /** Returns-to-stock bin; default: the bin each unit was picked from. */
  @IsOptional() @IsUUID() toBinId?: string;
  @clientEventId() clientEventId?: string;
}

export class PutBackDto {
  @IsOptional() @IsUUID() toBinId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---------------------------------------------------------------- manifests and dispatch
export class ListManifestsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(WMS_MANIFEST_STATUSES) status?: WmsManifestStatus;
  @IsOptional() @IsString() @MaxLength(80) courier_account_id?: string;
}

export class CreateManifestDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 80) courierAccountId!: string;
  @IsOptional() @IsString() @Length(1, 80) omsManifestId?: string;
}

export class DispatchScanDto {
  @IsOptional() @IsUUID() manifestId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  /** AWB or package ref. */
  @IsString() @Length(1, 80) @Matches(/^[A-Za-z0-9._/-]+$/) code!: string;
  @clientEventId() clientEventId?: string;
}

export class CloseManifestDto {
  @IsOptional() @IsBoolean() acceptExceptions?: boolean;
  @IsOptional() @IsString() @Length(3, 500) reason?: string;
}

export class SignatureDto {
  @IsString() @Length(2, 120) courierRepName!: string;
  @IsOptional() @IsUUID() signatureFileId?: string;
  @IsOptional() @IsString() @Length(1, 30) vehicleNo?: string;
  @clientEventId() clientEventId?: string;
}

export class DispatchLogQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsString() @MaxLength(80) courier_account_id?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
}

export class ExceptionsQuery extends ListQueryDto {
  @IsOptional() @IsUUID() location_id?: string;
}
