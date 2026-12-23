import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShipActor } from '../shipments/shipment-actor.decorator';
import type { ShipmentActor } from '../shipments/shipment-status';
import { CreatePickupDto, ListPickupsQuery } from './pickups.dto';
import { PickupsService } from './pickups.service';

/** Pickups (P3, Build Spec 1 §6.4). `/v1/pickups` is kept as an alias of `/v1/shipments/pickups`. */
@PermissionArea('oms.shipments.read', 'oms.pickups.manage')
@Controller(['shipments/pickups', 'pickups'])
export class PickupsController {
  constructor(private readonly pickups: PickupsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: ListPickupsQuery) {
    return this.pickups.list(organisationId, query);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreatePickupDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.pickups.create(organisationId, dto, actor);
  }

  @Get(':id')
  get(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.pickups.get(organisationId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.pickups.cancel(organisationId, id);
  }
}
