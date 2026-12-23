import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
} from 'class-validator';
import { CHANNEL_PROVIDERS, ChannelProvider, ListingFulfilment } from '../channel.entities';

const FULFILMENT = ['self', 'fba', 'fbf', 'ppmp'] as const;

export class CreateConnectionDto {
  @IsIn(CHANNEL_PROVIDERS) provider!: ChannelProvider;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @MaxLength(160) storeId?: string;
  @IsOptional() @IsUUID() defaultLocationId?: string;
  @IsOptional() @IsBoolean() autoConfirm?: boolean;
  @IsOptional() @IsIn(FULFILMENT) fulfilmentDefault?: ListingFulfilment;
  /** Provider credentials; encrypted at rest, never returned. */
  @IsOptional() @IsObject() credentials?: Record<string, string>;
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
}

export class UpdateConnectionDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @MaxLength(160) storeId?: string;
  @IsOptional() @IsUUID() defaultLocationId?: string;
  @IsOptional() @IsBoolean() autoConfirm?: boolean;
  @IsOptional() @IsIn(FULFILMENT) fulfilmentDefault?: ListingFulfilment;
  /** Sent only when the user changed them. */
  @IsOptional() @IsObject() credentials?: Record<string, string>;
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class SyncDto {
  @IsOptional() @IsString() since?: string;
}

export class UploadDto {
  /** The portal's CSV export as text. */
  @IsString() @Length(1, 10_000_000) csv!: string;
}
