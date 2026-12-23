import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import {
  AccuracyQuery,
  CancelCountTaskDto,
  CreateCountPlanDto,
  CreateCountTasksDto,
  ListCountPlansQuery,
  ListCountTasksQuery,
  ListVariancesQuery,
  RejectVarianceDto,
  SubmitCountDto,
  UpdateCountPlanDto,
  VarianceDecisionDto,
} from './counts.dto';
import { CountsService } from './counts.service';

/** P9 cycle counts (task.md §8.5). */
@Controller('wms')
export class CountsController {
  constructor(private readonly counts: CountsService) {}

  // ---------------------------------------------------------------- plans
  @Get('count-plans')
  @RequirePermission('wms.read')
  plans(@RequestCtx() ctx: Ctx, @Query() q: ListCountPlansQuery) {
    return this.counts.listPlans(ctx, q);
  }

  @Post('count-plans')
  @RequirePermission('wms.counts.manage')
  createPlan(@RequestCtx() ctx: Ctx, @Body() dto: CreateCountPlanDto) {
    return this.counts.createPlan(ctx, dto);
  }

  @Get('count-plans/:id')
  @RequirePermission('wms.read')
  plan(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.getPlan(ctx, id);
  }

  @Patch('count-plans/:id')
  @RequirePermission('wms.counts.manage')
  updatePlan(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCountPlanDto,
  ) {
    return this.counts.updatePlan(ctx, id, dto);
  }

  @Post('count-plans/:id/generate')
  @RequirePermission('wms.counts.manage')
  generate(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.generate(ctx, id);
  }

  // ---------------------------------------------------------------- tasks
  @Get('count-tasks')
  @RequirePermission('wms.read')
  tasks(@RequestCtx() ctx: Ctx, @Query() q: ListCountTasksQuery) {
    return this.counts.listTasks(ctx, q);
  }

  @Post('count-tasks')
  @RequirePermission('wms.counts.manage')
  createTasks(@RequestCtx() ctx: Ctx, @Body() dto: CreateCountTasksDto) {
    return this.counts.createTasks(ctx, dto);
  }

  @Get('count-tasks/:id')
  @RequirePermission('wms.read')
  task(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.getTask(ctx, id);
  }

  @Post('count-tasks/:id/claim')
  @RequirePermission('wms.counts.execute')
  claim(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.claim(ctx, id);
  }

  @Post('count-tasks/:id/release')
  @RequirePermission('wms.counts.execute')
  release(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.release(ctx, id);
  }

  @Post('count-tasks/:id/submit')
  @RequirePermission('wms.counts.execute')
  submit(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitCountDto,
  ) {
    return this.counts.submit(ctx, id, dto);
  }

  @Post('count-tasks/:id/variances/:lineId/approve')
  @RequirePermission('wms.counts.approve')
  approve(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: VarianceDecisionDto,
  ) {
    return this.counts.approveVariance(ctx, id, lineId, dto.note);
  }

  @Post('count-tasks/:id/variances/:lineId/reject')
  @RequirePermission('wms.counts.approve')
  reject(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: RejectVarianceDto,
  ) {
    return this.counts.rejectVariance(ctx, id, lineId, dto.note);
  }

  @Post('count-tasks/:id/cancel')
  @RequirePermission('wms.counts.manage')
  cancel(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelCountTaskDto,
  ) {
    return this.counts.cancel(ctx, id, dto.reason);
  }

  @Get('count-variances')
  @RequirePermission('wms.read')
  variances(@RequestCtx() ctx: Ctx, @Query() q: ListVariancesQuery) {
    return this.counts.listVariances(ctx, q);
  }

  @Get('counts/accuracy')
  @RequirePermission('wms.read')
  accuracy(@RequestCtx() ctx: Ctx, @Query() q: AccuracyQuery) {
    return this.counts.accuracy(ctx, q);
  }
}
