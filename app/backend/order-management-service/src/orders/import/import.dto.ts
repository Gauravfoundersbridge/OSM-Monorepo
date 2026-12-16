import { Allow, IsIn, IsObject, IsOptional, IsString, IsUUID, Length } from 'class-validator';

/**
 * Body of `POST /v1/orders/import/preview` and `/jobs`. Sent as multipart form fields when a file
 * is attached, so `mapping` may arrive as a JSON string; the service parses it.
 */
export class ImportRequestDto {
  @IsOptional() @IsUUID() previewId?: string;
  @Allow() mapping?: unknown;
  /** Name of a saved mapping to use instead of `mapping`. */
  @IsOptional() @IsString() @Length(1, 128) mappingName?: string;
}

export class SaveImportMappingDto {
  @IsString() @Length(1, 128) name!: string;
  @IsOptional() @IsIn(['orders']) kind?: 'orders';
  @IsObject() mapping!: Record<string, string>;
}
