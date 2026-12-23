import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import {
  NdrAssignDto,
  NdrBulkDto,
  NdrCloseDto,
  NdrContactDto,
  NdrCourierAckDto,
  NdrInboundDto,
  NdrListQueryDto,
  NdrMarkFakeDto,
  NdrNoteDto,
  NdrReattemptDto,
  NdrReplyDto,
  NdrRtoDto,
  NdrSummaryQueryDto,
  NdrAddressDto,
} from './dto/ndr.dto';
import { NdrActor, NdrService } from './ndr.service';

const uuid = new ParseUUIDPipe();
const BULK = ['prompt', 'reattempt', 'rto', 'assign'] as const;
const devOnly = () => {
  if (process.env.NODE_ENV === 'production') throw new NotFoundException();
};
const actorOf = (a: ChangeActor): NdrActor => ({
  source: 'user',
  by: a.by ?? null,
  requestId: a.requestId ?? null,
});

/** NDR workbench and record (Build Spec 1 §7.1, §11 `/ndr*`; design note 07). */
@PermissionArea('oms.ndr.read', 'oms.ndr.act')
@Controller('ndr')
export class NdrController {
  constructor(private readonly ndr: NdrService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: NdrListQueryDto) {
    return this.ndr.list(organisationId, query);
  }

  /** Declared before `:id`. */
  @Get('summary')
  summary(@OrganisationId() organisationId: string, @Query() query: NdrSummaryQueryDto) {
    return this.ndr.summary(organisationId, query);
  }

  @Post(`bulk/:action(${BULK.join('|')})`)
  @HttpCode(200)
  bulk(
    @OrganisationId() organisationId: string,
    @Param('action') action: (typeof BULK)[number],
    @Body() dto: NdrBulkDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.bulk(organisationId, action, dto, actorOf(actor));
  }

  /** Customer reply forwarded by notification-service from the BSP (`platform.whatsapp.inbound`). */
  @Post('inbound')
  @HttpCode(200)
  inbound(@OrganisationId() organisationId: string, @Body() dto: NdrInboundDto) {
    return this.ndr.inbound(organisationId, dto);
  }

  /** Dev: opens cases for shipments already in NDR. */
  @Post('backfill')
  @HttpCode(200)
  backfill(@OrganisationId() organisationId: string) {
    devOnly();
    return this.ndr.backfill(organisationId);
  }

  /** Dev: runs the automation pass now instead of waiting for the 5-minute job. */
  @Post('run-automation')
  @HttpCode(200)
  runAutomation(@OrganisationId() organisationId: string) {
    devOnly();
    return this.ndr.runAutomation(organisationId);
  }

  @Get(':id')
  record(@OrganisationId() organisationId: string, @Param('id', uuid) id: string) {
    return this.ndr.record(organisationId, id);
  }

  @Post(':id/contact')
  @HttpCode(200)
  contact(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrContactDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.contact(organisationId, id, dto, actorOf(actor));
  }

  @Post(':id/reattempt')
  @HttpCode(200)
  reattempt(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrReattemptDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.reattempt(organisationId, id, dto, actorOf(actor));
  }

  @Post(':id/update-address')
  @HttpCode(200)
  updateAddress(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrAddressDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.updateAddress(organisationId, id, dto, actorOf(actor));
  }

  @Post(':id/rto')
  @HttpCode(200)
  rto(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrRtoDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.rto(organisationId, id, dto, actorOf(actor));
  }

  @Post(':id/mark-fake')
  @HttpCode(200)
  markFake(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrMarkFakeDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.markFake(organisationId, id, dto.statement, actorOf(actor));
  }

  @Post(':id/courier-ack')
  @HttpCode(200)
  courierAck(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrCourierAckDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.courierAck(organisationId, id, dto, actorOf(actor));
  }

  @RequirePermission('oms.ndr.assign')
  @Post(':id/assign')
  @HttpCode(200)
  assign(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrAssignDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.assign(organisationId, id, dto.assignedTo ?? null, actorOf(actor));
  }

  @Post(':id/note')
  @HttpCode(200)
  note(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrNoteDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.note(organisationId, id, dto.note, actorOf(actor));
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrCloseDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.ndr.close(organisationId, id, dto.note, actorOf(actor));
  }

  @Post(':id/simulate-reply')
  @HttpCode(200)
  simulateReply(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: NdrReplyDto,
  ) {
    devOnly();
    return this.ndr.simulateReply(organisationId, id, dto);
  }
}

/** Shipment record NDR tab (§6.3). */
@PermissionArea('oms.ndr.read', 'oms.ndr.act')
@Controller('shipments')
export class ShipmentNdrController {
  constructor(private readonly ndr: NdrService) {}

  @Get(':id/ndr')
  forShipment(@OrganisationId() organisationId: string, @Param('id', uuid) id: string) {
    return this.ndr.forShipment(organisationId, id);
  }
}
