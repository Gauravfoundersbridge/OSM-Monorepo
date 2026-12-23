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
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShipActor } from '../shipments/shipment-actor.decorator';
import type { ShipmentActor } from '../shipments/shipment-status';
import { CreateManifestDto, ListManifestsQuery, ManifestItemsDto } from './manifests.dto';
import { ManifestsService } from './manifests.service';

/**
 * Manifests (P3, Build Spec 1 §6.4, §11). `/v1/manifests` is the §11 path, kept as an alias of
 * `/v1/shipments/manifests` (the screen route).
 */
@PermissionArea('oms.shipments.read', 'oms.manifests.manage')
@Controller(['shipments/manifests', 'manifests'])
export class ManifestsController {
  constructor(private readonly manifests: ManifestsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: ListManifestsQuery) {
    return this.manifests.list(organisationId, query);
  }

  @Post()
  create(@OrganisationId() organisationId: string, @Body() dto: CreateManifestDto) {
    return this.manifests.create(organisationId, dto);
  }

  @Get(':id')
  get(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.manifests.get(organisationId, id);
  }

  @Post(':id/items')
  @HttpCode(200)
  add(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ManifestItemsDto,
  ) {
    return this.manifests.addItems(organisationId, id, dto.shipmentIds);
  }

  @Delete(':id/items/:shipmentId')
  remove(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('shipmentId', ParseUUIDPipe) shipmentId: string,
  ) {
    return this.manifests.removeItem(organisationId, id, shipmentId);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.manifests.close(organisationId, id, actor);
  }

  @Get(':id/document')
  async document(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.manifests.document(organisationId, id);
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `inline; filename="${file.filename}"`,
    });
    return new StreamableFile(file.content);
  }
}
