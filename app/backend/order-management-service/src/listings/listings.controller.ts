import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
  ValidateIf,
} from 'class-validator';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import { ListingsService } from './listings.service';

export class MapListingDto {
  @IsString() @Length(1, 64) masterSku!: string;
}

export class PatchListingDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) buffer?: number | null;
  @IsOptional() @IsBoolean() syncEnabled?: boolean;
  @IsOptional() @IsIn(['self', 'fba', 'fbf', 'ppmp']) fulfilmentType?:
    'self' | 'fba' | 'fbf' | 'ppmp';
  @IsOptional() @IsIn(['active', 'inactive', 'suppressed']) status?:
    'active' | 'inactive' | 'suppressed';
}

export class BulkMapDto {
  @IsOptional() @IsString() csv?: string;
  @IsOptional()
  @IsArray()
  rows?: { connectionId?: string; channel?: string; channelSku: string; masterSku: string }[];
}

const ID = ':id([0-9a-fA-F-]{36})';

/**
 * Channel listings and SKU mapping (Build Spec 1 §8.2). `/v1/listings` is the §11 path;
 * `/v1/channels/listings` is kept as an alias.
 */
@PermissionArea('oms.orders.read', 'oms.listings.manage')
@Controller(['channels/listings', 'listings'])
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  list(
    @OrganisationId() org: string,
    @Query('tab') tab?: string,
    @Query('connectionId') connectionId?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.listings.list(org, {
      tab,
      connectionId,
      q,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('bulk-map')
  @HttpCode(200)
  bulkMap(@OrganisationId() org: string, @Body() dto: BulkMapDto, @Actor() actor: ChangeActor) {
    return this.listings.bulkMap(org, dto, actor);
  }

  @Get(`${ID}/suggestions`)
  suggestions(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.listings.suggestions(org, id);
  }

  @Post(`${ID}/map`)
  @HttpCode(200)
  map(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MapListingDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.listings.map(org, id, dto.masterSku, actor);
  }

  @Post(`${ID}/unmap`)
  @HttpCode(200)
  unmap(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.listings.unmap(org, id);
  }

  @Patch(ID)
  patch(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchListingDto,
  ) {
    return this.listings.patch(org, id, dto);
  }
}
