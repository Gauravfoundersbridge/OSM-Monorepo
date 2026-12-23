import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { UploadedImportFile } from '../orders/import/import-jobs.service';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CreateOverrideDto,
  ImportServiceabilityDto,
  ListOverridesQuery,
  ListServiceabilityQuery,
  LookupServiceabilityQuery,
} from './dto/serviceability.dto';
import {
  CoverageReport,
  ImportResult,
  LookupResult,
  OverrideView,
  ServiceabilityService,
  ServiceabilityView,
} from './serviceability.service';

const upload = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

/**
 * Pincode coverage per courier account and mode (Build Spec 1 §8.6, §11 `GET /serviceability`,
 * `POST /serviceability/import`, overrides, coverage). `/v1/couriers/serviceability` is the P1-17
 * path the web app already calls, kept as an alias.
 */
@PermissionArea('oms.couriers.read', 'oms.serviceability.manage')
@Controller(['couriers/serviceability', 'serviceability'])
export class ServiceabilityController {
  constructor(private readonly serviceability: ServiceabilityService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListServiceabilityQuery,
  ): Promise<ListResult<ServiceabilityView>> {
    return this.serviceability.list(organisationId, query);
  }

  /** multipart: `file` (CSV `pincode,mode,cod,prepaid,reverse,tat_days`) + `courierAccountId`. */
  @Post('import')
  @HttpCode(200)
  @UseInterceptors(upload)
  import(
    @OrganisationId() organisationId: string,
    @UploadedFile() file: UploadedImportFile | undefined,
    @Body() body: ImportServiceabilityDto,
  ): Promise<ImportResult> {
    return this.serviceability.importCsv(organisationId, body.courierAccountId, file, body.source);
  }

  @Get('coverage')
  coverage(@OrganisationId() organisationId: string): Promise<CoverageReport> {
    return this.serviceability.coverage(organisationId);
  }

  @Get('overrides')
  listOverrides(
    @OrganisationId() organisationId: string,
    @Query() query: ListOverridesQuery,
  ): Promise<ListResult<OverrideView>> {
    return this.serviceability.listOverrides(organisationId, query);
  }

  @Post('overrides')
  createOverride(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateOverrideDto,
    @Actor() actor: ChangeActor,
  ): Promise<OverrideView> {
    return this.serviceability.createOverride(organisationId, dto, actor);
  }

  @Delete('overrides/:id')
  deleteOverride(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ id: string; deleted: true }> {
    return this.serviceability.deleteOverride(organisationId, id);
  }
}

/** §11 `GET /shipping/serviceability?pincode=&cod=&weight=`: lookup tool across couriers. */
@PermissionArea('oms.couriers.read', 'oms.serviceability.manage')
@Controller('shipping/serviceability')
export class ShippingServiceabilityController {
  constructor(private readonly serviceability: ServiceabilityService) {}

  @Get()
  lookup(
    @OrganisationId() organisationId: string,
    @Query() query: LookupServiceabilityQuery,
  ): Promise<LookupResult> {
    return this.serviceability.lookup(organisationId, query);
  }
}

/** Pull coverage from the courier's API; a stub until the connectors exist (P3/P8). */
@PermissionArea('oms.couriers.read', 'oms.serviceability.manage')
@Controller('courier-accounts')
export class CourierServiceabilitySyncController {
  constructor(private readonly serviceability: ServiceabilityService) {}

  @Post(':id/sync-serviceability')
  @HttpCode(200)
  sync(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ status: 'not_available'; message: string }> {
    return this.serviceability.syncServiceability(organisationId, id);
  }
}
