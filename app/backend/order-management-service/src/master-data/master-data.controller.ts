import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CreateLocationDto,
  CreateSkuDto,
  ListLocationsWithRegistrationsQuery,
  UpdateLocationDto,
  ListMasterDataQuery,
  SearchPincodesQuery,
} from './dto/master-data.dto';
import { Location } from './entities/location.entity';
import { Sku } from './entities/sku.entity';
import { MasterDataService } from './master-data.service';
import { PincodesService, PincodeView } from './pincodes.service';
import { PickupLocationsService, PickupLocationView } from './pickup-locations.service';

@PermissionArea('oms.orders.read', 'oms.settings.manage')
@Controller('locations')
export class LocationsController {
  constructor(
    private readonly masterData: MasterDataService,
    private readonly pickupLocations: PickupLocationsService,
  ) {}

  /** `include=registrations` adds each location's courier registration status (pickup addresses). */
  @Get()
  async list(
    @OrganisationId() organisationId: string,
    @Query() query: ListLocationsWithRegistrationsQuery,
  ): Promise<ListResult<Location | PickupLocationView>> {
    const { include, ...rest } = query;
    const page = await this.masterData.listLocations(organisationId, rest);
    if (include !== 'registrations') return page;
    return {
      ...page,
      items: await this.pickupLocations.withRegistrations(organisationId, page.items),
    };
  }

  @Get(':id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PickupLocationView> {
    return this.pickupLocations.get(organisationId, id);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateLocationDto,
    @Actor() actor: ChangeActor,
  ): Promise<PickupLocationView> {
    return this.pickupLocations.create(organisationId, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLocationDto,
    @Actor() actor: ChangeActor,
  ): Promise<PickupLocationView> {
    return this.pickupLocations.update(organisationId, id, dto, actor);
  }
}

@PermissionArea('oms.orders.read', 'oms.settings.manage')
@Controller('skus')
export class SkusController {
  constructor(private readonly masterData: MasterDataService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListMasterDataQuery,
  ): Promise<ListResult<Sku>> {
    return this.masterData.listSkus(organisationId, query);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateSkuDto,
    @Actor() actor: ChangeActor,
  ): Promise<Sku> {
    return this.masterData.createSku(organisationId, dto, actor);
  }
}

/** Platform-wide reference data; still behind the tenant header like every /v1 route. */
@PermissionArea('oms.orders.read', 'oms.settings.manage')
@Controller('pincodes')
export class PincodesController {
  constructor(private readonly pincodes: PincodesService) {}

  @Get()
  search(
    @OrganisationId() _organisationId: string,
    @Query() query: SearchPincodesQuery,
  ): ReturnType<PincodesService['search']> {
    return this.pincodes.search(query.search, query.limit);
  }

  @Get(':pincode')
  lookup(
    @OrganisationId() _organisationId: string,
    @Param('pincode') pincode: string,
  ): Promise<PincodeView> {
    return this.pincodes.lookup(pincode);
  }
}
