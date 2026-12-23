import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShippingRatesDto } from './dto/shipping-rates.dto';
import { ShippingRatesResult, ShippingRatesService } from './shipping-rates.service';

/** Rate calculator (P2-06, Build Spec 1 §8.5, §11). `GET /shipping/serviceability` is owner I's. */
@PermissionArea('oms.couriers.read', 'oms.shipments.create')
@Controller('shipping')
export class ShippingRatesController {
  constructor(private readonly rates: ShippingRatesService) {}

  /** Quotes every active courier account; read-only (POST only because of the body). */
  @Post('rates')
  @HttpCode(200)
  quote(
    @OrganisationId() organisationId: string,
    @Body() dto: ShippingRatesDto,
  ): Promise<ShippingRatesResult> {
    return this.rates.rates(organisationId, dto);
  }
}
