import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Desk, DeskActor } from '../common/desk-actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import {
  BankDetailsDto,
  CreateRefundDto,
  RefundBulkDto,
  RefundCompleteDto,
  RefundListQueryDto,
  RefundNoteDto,
  RefundRejectDto,
} from './dto/refunds.dto';
import { RefundsService } from './refunds.service';

/** Refund queue and records (Build Spec 1 §7.4, §11; design note 08). */
@PermissionArea('oms.refunds.read', 'oms.refunds.create')
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: RefundListQueryDto) {
    return this.refunds.list(organisationId, query);
  }

  @Get('summary')
  summary(@OrganisationId() organisationId: string) {
    return this.refunds.summary(organisationId);
  }

  @Get('bank-transfer-export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="refund-bank-transfers.csv"')
  bankTransferExport(@OrganisationId() organisationId: string) {
    return this.refunds.bankTransferExport(organisationId);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateRefundDto,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.create(organisationId, dto, actor);
  }

  @RequirePermission('oms.refunds.approve')
  @Post('bulk/approve')
  bulkApprove(
    @OrganisationId() organisationId: string,
    @Body() dto: RefundBulkDto,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.bulkApprove(organisationId, dto.ids, actor);
  }

  @Get(':id')
  record(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.record(organisationId, id);
  }

  @RequirePermission('oms.refunds.approve')
  @Post(':id/approve')
  approve(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundNoteDto,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.approve(organisationId, id, dto.note, actor);
  }

  @RequirePermission('oms.refunds.approve')
  @Post(':id/reject')
  reject(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundRejectDto,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.reject(organisationId, id, dto.reason, actor);
  }

  @RequirePermission('oms.refunds.execute')
  @Post(':id/execute')
  execute(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.execute(organisationId, id, actor);
  }

  @RequirePermission('oms.refunds.execute')
  @Post(':id/retry')
  retry(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.retry(organisationId, id, actor);
  }

  @RequirePermission('oms.refunds.execute')
  @Post(':id/mark-completed')
  markCompleted(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundCompleteDto,
    @Desk() actor: DeskActor,
  ) {
    return this.refunds.markCompleted(organisationId, id, dto, actor);
  }

  @RequirePermission('oms.refunds.execute')
  @Patch(':id/bank-details')
  bankDetails(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BankDetailsDto,
  ) {
    return this.refunds.updateBankDetails(organisationId, id, dto);
  }
}

/** Order record Refunds tab (§5.2). */
@PermissionArea('oms.refunds.read', 'oms.refunds.create')
@Controller('orders/:orderId/refunds')
export class OrderRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.refunds.forOrder(organisationId, orderId);
  }
}
