import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShipmentRow } from './shipment-rows';
import { IngestResult } from './tracking-ingest.service';
import { NotificationRow, TrackingEventView, TrackingService } from './tracking.service';
import { NotificationListQueryDto, SimulateDto, TrackingBoardQueryDto } from './dto/tracking.dto';

/** Ops tracking board, notification log and the development simulator (P4, §6.5). */
@PermissionArea('oms.shipments.read', 'oms.shipments.create')
@Controller('tracking')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get()
  board(
    @OrganisationId() organisationId: string,
    @Query() query: TrackingBoardQueryDto,
  ): Promise<ListResult<ShipmentRow>> {
    return this.tracking.board(organisationId, query);
  }

  @Get('notifications')
  notifications(
    @OrganisationId() organisationId: string,
    @Query() query: NotificationListQueryDto,
  ): Promise<ListResult<NotificationRow>> {
    return this.tracking.notifications(organisationId, query);
  }

  @Post('simulate/:shipmentId')
  simulate(
    @OrganisationId() organisationId: string,
    @Param('shipmentId', ParseUUIDPipe) shipmentId: string,
    @Body() body: SimulateDto,
  ): Promise<IngestResult> {
    return this.tracking.simulate(organisationId, shipmentId, body);
  }
}

/** Tracking routes on the shipment record (§11): events and force poll. */
@PermissionArea('oms.shipments.read', 'oms.shipments.create')
@Controller('shipments')
export class ShipmentTrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get(':id/events')
  events(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TrackingEventView[]> {
    return this.tracking.events(organisationId, id);
  }

  @Post(':id/refresh-tracking')
  refresh(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IngestResult> {
    return this.tracking.refresh(organisationId, id);
  }
}

/** Courier push webhooks: `/v1/webhooks/in/:courier/:connectionId` (no login; token checked). */
@Controller('webhooks/in')
export class CourierWebhookController {
  constructor(private readonly tracking: TrackingService) {}

  @Post(':courier/:connectionId')
  receive(
    @Param('courier') courier: string,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
    @Headers('x-webhook-token') token: string | undefined,
  ): Promise<{ accepted: number; unknownAwbs: string[]; results: IngestResult[] }> {
    return this.tracking.webhook(courier, connectionId, body, token);
  }
}
