import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import {
  BundlesQuery,
  CancelKittingDto,
  CreateKittingDto,
  ExecuteKittingDto,
  ListKittingQuery,
} from './kitting.dto';
import { KittingService } from './kitting.service';

/** P9 kitting (task.md §8.5). */
@Controller('wms')
export class KittingController {
  constructor(private readonly kitting: KittingService) {}

  @Get('kitting')
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() q: ListKittingQuery) {
    return this.kitting.list(ctx, q);
  }

  @Get('kitting/bundles')
  @RequirePermission('wms.read')
  bundles(@RequestCtx() ctx: Ctx, @Query() q: BundlesQuery) {
    return this.kitting.bundles(ctx, q.location_id);
  }

  @Post('kitting')
  @RequirePermission('wms.kitting.execute')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateKittingDto) {
    return this.kitting.create(ctx, dto);
  }

  @Get('kitting/:id')
  @RequirePermission('wms.read')
  get(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.kitting.get(ctx, id);
  }

  @Post('kitting/:id/execute')
  @RequirePermission('wms.kitting.execute')
  execute(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExecuteKittingDto,
  ) {
    return this.kitting.execute(ctx, id, dto.clientEventId);
  }

  @Post('kitting/:id/cancel')
  @RequirePermission('wms.kitting.execute')
  cancel(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelKittingDto,
  ) {
    return this.kitting.cancel(ctx, id, dto.reason);
  }
}
