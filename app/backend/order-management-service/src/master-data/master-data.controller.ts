import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CreateLocationDto,
  CreateSkuDto,
  ListLocationsQuery,
  ListMasterDataQuery,
  SearchPincodesQuery,
} from './dto/master-data.dto';
import { Location } from './entities/location.entity';
import { Sku } from './entities/sku.entity';
import { MasterDataService } from './master-data.service';
import { PincodesService, PincodeView } from './pincodes.service';

@Controller('locations')
export class LocationsController {
  constructor(private readonly masterData: MasterDataService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListLocationsQuery,
  ): Promise<ListResult<Location>> {
    return this.masterData.listLocations(organisationId, query);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateLocationDto,
    @Actor() actor: ChangeActor,
  ): Promise<Location> {
    return this.masterData.createLocation(organisationId, dto, actor);
  }
}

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
