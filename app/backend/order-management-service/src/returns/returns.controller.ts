import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Desk, DeskActor } from '../common/desk-actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import {
  ApproveReturnDto,
  CreateReturnDto,
  GradeReturnDto,
  MarkReceivedDto,
  NoteDto,
  OptionalNoteDto,
  PolicyCheckQueryDto,
  ReasonDto,
  ReturnListQueryDto,
  SchedulePickupDto,
  SimulateReverseDto,
} from './dto/returns.dto';
import { ReturnsService } from './returns.service';

/** Returns workbench and records (Build Spec 1 §7.2, §11; design note 08; ClickPost returns). */
@PermissionArea('oms.returns.read', 'oms.returns.create')
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: ReturnListQueryDto) {
    return this.returns.list(organisationId, query);
  }

  @Get('summary')
  summary(@OrganisationId() organisationId: string) {
    return this.returns.summary(organisationId);
  }

  @Get('policy-check')
  policyCheck(@OrganisationId() organisationId: string, @Query() query: PolicyCheckQueryDto) {
    const lines = (query.lines ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [orderLineId, qty] = part.split(':');
        return { orderLineId, qty: Math.max(Number(qty) || 1, 1) };
      });
    return this.returns.policyCheck(organisationId, query.orderId, lines, query.reason ?? 'other');
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateReturnDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.create(organisationId, dto, actor);
  }

  @Get(':id')
  record(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.returns.record(organisationId, id);
  }

  @RequirePermission('oms.returns.approve')
  @Post(':id/approve')
  approve(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveReturnDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.approve(organisationId, id, dto, actor);
  }

  @RequirePermission('oms.returns.reject')
  @Post(':id/reject')
  reject(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.reject(organisationId, id, dto.reason, actor);
  }

  @Get(':id/pickup-options')
  pickupOptions(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.returns.pickupOptions(organisationId, id);
  }

  @Post(':id/schedule-pickup')
  schedulePickup(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SchedulePickupDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.schedulePickup(organisationId, id, dto, actor);
  }

  @Post(':id/cancel-pickup')
  cancelPickup(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.cancelPickup(organisationId, id, actor);
  }

  /** Sandbox / dev: advance the reverse shipment like courier scans would. */
  @Post(':id/simulate-reverse')
  simulateReverse(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SimulateReverseDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.simulateReverse(organisationId, id, dto.step, actor);
  }

  @Post(':id/mark-received')
  markReceived(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkReceivedDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.markReceived(organisationId, id, dto, { ...actor, source: 'user' });
  }

  @Post(':id/grade')
  grade(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GradeReturnDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.grade(organisationId, id, dto, actor);
  }

  @Post(':id/raise-claim')
  raiseClaim(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.raiseClaim(organisationId, id, dto.note, actor);
  }

  @Post(':id/close')
  close(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OptionalNoteDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.close(organisationId, id, dto.note, actor);
  }

  @Post(':id/note')
  note(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @Desk() actor: DeskActor,
  ) {
    return this.returns.note(organisationId, id, dto.note, actor);
  }
}

/** Order record Returns tab (§5.2). */
@PermissionArea('oms.returns.read', 'oms.returns.create')
@Controller('orders/:orderId/returns')
export class OrderReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.returns.forOrder(organisationId, orderId);
  }
}
