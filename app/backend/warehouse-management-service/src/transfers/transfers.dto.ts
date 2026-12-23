import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  WMS_TRANSFER_RESOLUTIONS,
  WMS_TRANSFER_STATUSES,
  WmsTransferResolution,
  WmsTransferStatus,
} from '@oms/shared-types';
import { ListQueryDto } from '../common/pagination/list-query';

/** DTOs for P9 stock transfers (STN, task.md §8.5). */

export class ListTransfersQuery extends ListQueryDto {
  /** Matches the source or the destination. */
  @IsOptional() @IsUUID() location_id?: string;
  @IsOptional() @IsIn(['outgoing', 'incoming']) direction?: 'outgoing' | 'incoming';
  @IsOptional() @IsIn(WMS_TRANSFER_STATUSES) status?: WmsTransferStatus;
  @IsOptional() @IsIn(['true']) overdue?: 'true';
}

export class TransferLineDto {
  @IsUUID() skuId!: string;
  @IsOptional() @IsUUID() batchId?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() @Max(1_000_000) qty!: number;
}

export class CreateTransferDto {
  @IsUUID() fromLocationId!: string;
  @IsUUID() toLocationId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(90) expectedDays?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TransferLineDto)
  lines!: TransferLineDto[];
}

export class UpdateTransferDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TransferLineDto)
  lines?: TransferLineDto[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(90) expectedDays?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

export class ApproveTransferDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class DispatchTransferDto {
  @IsString() @Length(1, 20) vehicleNo!: string;
  @IsOptional() @IsString() @MaxLength(120) transporterName?: string;
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class ReceiveLineDto {
  @IsUUID() lineId!: string;
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  receivedQty!: number;
}

export class ReceiveTransferDto {
  @IsOptional() @IsUUID() receivingBinId?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  lines!: ReceiveLineDto[];
  @IsOptional() @IsString() @Length(1, 80) clientEventId?: string;
}

export class DisputeTransferDto {
  @IsString() @Length(1, 200) reason!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ResolveTransferDto {
  @IsIn(WMS_TRANSFER_RESOLUTIONS) resolution!: WmsTransferResolution;
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CancelTransferDto {
  @IsString() @Length(1, 200) reason!: string;
}
