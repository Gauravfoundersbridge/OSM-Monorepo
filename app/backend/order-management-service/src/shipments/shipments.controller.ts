import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import {
  BulkShipmentsDto,
  ChangeCourierDto,
  CreateShipmentDto,
  ListShipmentsQuery,
  MarkDeliveredDto,
  NoteDto,
  ReasonDto,
  UpdatePackagesDto,
} from './dto/shipment.dto';
import { ShipActor } from './shipment-actor.decorator';
import type { ShipmentActor } from './shipment-status';
import { ShipmentListItem, ShipmentRecord } from './shipment-views';
import { ShipmentsService } from './shipments.service';

const ID = ':id([0-9a-fA-F-]{36})';

/**
 * Shipments (P3, Build Spec 1 §6.2–6.4, §11). `/shipments/manifests` and `/shipments/pickups`
 * are other controllers registered before this one; record routes only match UUIDs.
 */
@PermissionArea('oms.shipments.read', 'oms.shipments.create')
@Controller('shipments')
export class ShipmentsController {
  constructor(private readonly shipments: ShipmentsService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListShipmentsQuery,
  ): Promise<ListResult<ShipmentListItem>> {
    return this.shipments.list(organisationId, query);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="shipments.csv"')
  export(
    @OrganisationId() organisationId: string,
    @Query() query: ListShipmentsQuery,
  ): Promise<string> {
    return this.shipments.exportCsv(organisationId, query);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateShipmentDto,
    @ShipActor() actor: ShipmentActor,
  ): Promise<ShipmentRecord> {
    return this.shipments.create(organisationId, dto, actor);
  }

  @Post('bulk')
  @HttpCode(200)
  bulk(
    @OrganisationId() organisationId: string,
    @Body() dto: BulkShipmentsDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.bulk(organisationId, dto, actor);
  }

  @Get(ID)
  record(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShipmentRecord> {
    return this.shipments.record(organisationId, id);
  }

  @Post(`${ID}/label`)
  @HttpCode(200)
  label(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.generateLabel(organisationId, id, actor);
  }

  @RequirePermission('oms.shipments.cancel')
  @Post(`${ID}/cancel`)
  @HttpCode(200)
  cancel(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.cancel(organisationId, id, dto.reason, actor);
  }

  @RequirePermission('oms.shipments.change_courier')
  @Post(`${ID}/change-courier`)
  @HttpCode(200)
  changeCourier(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeCourierDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.changeCourier(organisationId, id, dto, actor);
  }

  @Put(`${ID}/packages`)
  packages(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePackagesDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.updatePackages(organisationId, id, dto.packages, actor);
  }

  @RequirePermission('oms.shipments.manual_outcome')
  @Post(`${ID}/mark-delivered`)
  @HttpCode(200)
  markDelivered(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkDeliveredDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.markDelivered(organisationId, id, dto, actor);
  }

  @RequirePermission('oms.shipments.manual_outcome')
  @Post(`${ID}/mark-lost`)
  @HttpCode(200)
  markLost(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.markLost(organisationId, id, dto.note, actor);
  }

  @RequirePermission('oms.shipments.manual_outcome')
  @Post(`${ID}/convert-rto`)
  @HttpCode(200)
  convertRto(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.convertRto(organisationId, id, dto.note, actor);
  }

  @Post(`${ID}/reattempt`)
  @HttpCode(200)
  reattempt(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @ShipActor() actor: ShipmentActor,
  ) {
    return this.shipments.reattempt(organisationId, id, dto.note, actor);
  }
}

/** `GET /v1/orders/:id/shipments`: shipment summaries for the order record. */
@PermissionArea('oms.shipments.read', 'oms.shipments.create')
@Controller('orders')
export class OrderShipmentsController {
  constructor(private readonly shipments: ShipmentsService) {}

  @Get(`${ID}/shipments`)
  forOrder(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.shipments.forOrder(organisationId, id);
  }
}
