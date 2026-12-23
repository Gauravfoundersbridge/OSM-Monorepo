import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { toCards } from './dashboard-cards';
import { DashboardService } from './dashboard.service';

export class OpsDashboardQueryDto {
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsString() @MaxLength(64) channel?: string;
}

/** `GET /v1/oms/dashboard` — operations dashboard (Build Spec 1 §7.6). */
@PermissionArea('oms.orders.read', 'oms.orders.read')
@Controller('oms/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  async get(@OrganisationId() organisationId: string, @Query() query: OpsDashboardQueryDto) {
    const view = await this.dashboard.dashboard(organisationId, query);
    return { ...view, cards: toCards(view) };
  }
}
