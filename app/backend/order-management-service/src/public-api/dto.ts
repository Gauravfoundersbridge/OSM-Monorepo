import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CANCEL_REASONS } from '../orders/dto/create-order.dto';
import { API_KEY_SCOPES } from './api-keys';

export class CreateApiKeyDto {
  @IsString() @Length(1, 80) name!: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(API_KEY_SCOPES, { each: true })
  scopes?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(6000) rateLimitPerMin?: number;
}

export class PublicCancelDto {
  @IsOptional() @IsIn(CANCEL_REASONS) reasonCode?: (typeof CANCEL_REASONS)[number];
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
