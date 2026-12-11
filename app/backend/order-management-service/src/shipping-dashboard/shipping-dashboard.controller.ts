import { Controller, Get, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShippingDashboardService } from './shipping-dashboard.service';

export class DashboardQueryDto {
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(['cod', 'prepaid']) paymentMode?: string;
}

/** `GET /v1/shipping/dashboard` — ClickPost-style shipping analytics (P4). */
@Controller('shipping/dashboard')
export class ShippingDashboardController {
  constructor(private readonly dashboard: ShippingDashboardService) {}

  @Get()
  get(@OrganisationId() organisationId: string, @Query() query: DashboardQueryDto) {
    return this.dashboard.dashboard(organisationId, query);
  }
}
