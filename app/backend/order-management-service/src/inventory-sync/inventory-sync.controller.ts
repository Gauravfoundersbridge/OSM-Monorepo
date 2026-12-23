import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { IsArray, IsOptional, IsUUID } from 'class-validator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { InventorySyncService } from './inventory-sync.service';

export class PushDto {
  @IsOptional() @IsUUID() connectionId?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) listingIds?: string[];
}

/**
 * Inventory sync (Build Spec 1 §8.3): per channel × SKU push state, push now, push log.
 * `/v1/inventory-sync` is the §11 path; `/v1/channels/inventory` kept as an alias.
 */
@PermissionArea('oms.orders.read', 'oms.inventory_sync.manage')
@Controller(['channels/inventory', 'inventory-sync'])
export class InventorySyncController {
  constructor(private readonly inventory: InventorySyncService) {}

  @Get()
  list(
    @OrganisationId() org: string,
    @Query('connectionId') connectionId?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventory.rows(org, {
      connectionId,
      q,
      status,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** Push now; runs in the background and answers with how many listings are queued. */
  @Post('push')
  @HttpCode(202)
  async push(@OrganisationId() org: string, @Body() dto: PushDto) {
    const eligible = await this.inventory.eligible(org, dto.connectionId, dto.listingIds);
    void this.inventory
      .push(org, { connectionId: dto.connectionId, listingIds: dto.listingIds, trigger: 'manual' })
      .catch(() => undefined);
    return { queued: eligible.length };
  }

  @Get('log')
  log(
    @OrganisationId() org: string,
    @Query('connectionId') connectionId?: string,
    @Query('listingId') listingId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventory.pushLog(org, {
      connectionId,
      listingId,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
