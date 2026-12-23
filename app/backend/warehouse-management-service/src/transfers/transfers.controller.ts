import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import {
  ApproveTransferDto,
  CancelTransferDto,
  CreateTransferDto,
  DispatchTransferDto,
  DisputeTransferDto,
  ListTransfersQuery,
  ReceiveTransferDto,
  ResolveTransferDto,
  UpdateTransferDto,
} from './transfers.dto';
import { TransfersService } from './transfers.service';

/** P9 stock transfers (STN, task.md §8.5). */
@Controller('wms')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get('transfers')
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() q: ListTransfersQuery) {
    return this.transfers.list(ctx, q);
  }

  @Post('transfers')
  @RequirePermission('wms.transfers.create')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateTransferDto) {
    return this.transfers.create(ctx, dto);
  }

  @Post('transfers/alerts/run')
  @RequirePermission('wms.transfers.approve')
  alerts(@RequestCtx() ctx: Ctx) {
    return this.transfers.raiseAlerts(ctx.organisationId);
  }

  @Get('transfers/:id')
  @RequirePermission('wms.read')
  get(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.get(ctx, id);
  }

  @Patch('transfers/:id')
  @RequirePermission('wms.transfers.create')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransferDto,
  ) {
    return this.transfers.update(ctx, id, dto);
  }

  /** Within the threshold `wms.transfers.create` suffices; above it the service needs approve. */
  @Post('transfers/:id/approve')
  @RequirePermission('wms.transfers.create')
  approve(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveTransferDto,
  ) {
    return this.transfers.approve(ctx, id, dto.note);
  }

  @Post('transfers/:id/pick')
  @RequirePermission('wms.transfers.dispatch')
  pick(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.pick(ctx, id);
  }

  @Post('transfers/:id/dispatch')
  @RequirePermission('wms.transfers.dispatch')
  dispatch(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DispatchTransferDto,
  ) {
    return this.transfers.dispatch(ctx, id, dto);
  }

  @Post('transfers/:id/receive')
  @RequirePermission('wms.transfers.receive')
  receive(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveTransferDto,
  ) {
    return this.transfers.receive(ctx, id, dto);
  }

  @Post('transfers/:id/dispute')
  @RequirePermission('wms.transfers.receive')
  dispute(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisputeTransferDto,
  ) {
    return this.transfers.dispute(ctx, id, dto);
  }

  @Post('transfers/:id/resolve')
  @RequirePermission('wms.transfers.approve')
  resolve(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveTransferDto,
  ) {
    return this.transfers.resolve(ctx, id, dto);
  }

  @Post('transfers/:id/cancel')
  @RequirePermission('wms.transfers.create')
  cancel(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelTransferDto,
  ) {
    return this.transfers.cancel(ctx, id, dto.reason);
  }
}
