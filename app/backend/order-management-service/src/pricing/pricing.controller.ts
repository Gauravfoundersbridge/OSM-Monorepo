import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ExpectedValuesView, PricingService } from './pricing.service';

/** Expected values per order (Build Spec 1 §10, §5.2 expected values block). */
@PermissionArea('oms.orders.read', 'oms.orders.edit')
@Controller('orders')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get(':id/expected-values')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ExpectedValuesView> {
    return this.pricing.get(organisationId, id);
  }

  @Post(':id/expected-values/recompute')
  recompute(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ExpectedValuesView> {
    return this.pricing.recompute(organisationId, id);
  }
}
