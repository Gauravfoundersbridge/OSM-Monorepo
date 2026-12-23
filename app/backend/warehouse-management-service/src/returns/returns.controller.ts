import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import {
  AddReturnItemDto,
  CancelReceiptDto,
  CreateReturnReceiptDto,
  GradeReceiptDto,
  ListExpectedReturnsQuery,
  ListReceiptsQuery,
  ListReturnItemsQuery,
  OmsReturnEventDto,
  ReceiptActionDto,
  ReturnLookupQuery,
  StubReturnsDto,
} from './returns.dto';
import { ReturnsService } from './returns.service';

/** P9 returns and RTO (task.md §8.5). */
@Controller('wms')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get('returns/expected')
  @RequirePermission('wms.read')
  expected(@RequestCtx() ctx: Ctx, @Query() q: ListExpectedReturnsQuery) {
    return this.returns.listExpected(ctx, q);
  }

  @Get('returns/lookup')
  @RequirePermission('wms.read')
  lookup(@RequestCtx() ctx: Ctx, @Query() q: ReturnLookupQuery) {
    return this.returns.lookup(ctx, q.code, q.location_id);
  }

  @Get('returns/receipts')
  @RequirePermission('wms.read')
  receipts(@RequestCtx() ctx: Ctx, @Query() q: ListReceiptsQuery) {
    return this.returns.listReceipts(ctx, q);
  }

  @Get('returns/items')
  @RequirePermission('wms.read')
  items(@RequestCtx() ctx: Ctx, @Query() q: ListReturnItemsQuery) {
    return this.returns.listItems(ctx, q);
  }

  @Get('returns/receipts/:id')
  @RequirePermission('wms.read')
  receipt(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.returns.getReceipt(ctx, id);
  }

  @Post('returns/receipts')
  @RequirePermission('wms.returns.receive')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateReturnReceiptDto) {
    return this.returns.createReceipt(ctx, dto);
  }

  @Post('returns/receipts/:id/items')
  @RequirePermission('wms.returns.receive')
  addItem(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddReturnItemDto,
  ) {
    return this.returns.addItem(ctx, id, dto);
  }

  @Delete('returns/receipts/:id/items/:itemId')
  @RequirePermission('wms.returns.receive')
  removeItem(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.returns.removeItem(ctx, id, itemId);
  }

  @Post('returns/receipts/:id/receive')
  @RequirePermission('wms.returns.receive')
  receive(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiptActionDto,
  ) {
    return this.returns.receive(ctx, id, dto.clientEventId);
  }

  @Post('returns/receipts/:id/grade')
  @RequirePermission('wms.returns.grade')
  grade(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GradeReceiptDto,
  ) {
    return this.returns.grade(ctx, id, dto);
  }

  @Post('returns/receipts/:id/post')
  @RequirePermission('wms.returns.grade')
  post(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiptActionDto,
  ) {
    return this.returns.post(ctx, id, dto.clientEventId);
  }

  @Post('returns/receipts/:id/cancel')
  @RequirePermission('wms.returns.receive')
  cancel(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelReceiptDto,
  ) {
    return this.returns.cancel(ctx, id, dto.reason);
  }

  // ---------------------------------------------------------------- OMS stub (P9, P7-INT-01 style)
  /** Accepts `oms.return.approved` / `oms.shipment.rto_initiated|rto_delivered`. */
  @Post('integrations/oms/return-events')
  @RequirePermission('wms.setup.manage')
  omsEvent(@RequestCtx() ctx: Ctx, @Body() dto: OmsReturnEventDto) {
    return this.returns.onOmsEvent(ctx, dto);
  }

  /** Stub generator: expected returns and RTOs for dispatched orders. */
  @Post('integrations/oms/stub-returns')
  @RequirePermission('wms.setup.manage')
  stubReturns(@RequestCtx() ctx: Ctx, @Body() dto: StubReturnsDto) {
    return this.returns.stubReturns(ctx, dto);
  }
}
