import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import { FilesService, MAX_FILE_BYTES, UploadedBlob } from '../files/files.service';
import { ExpectationsService } from './expectations.service';
import { GrnsService } from './grns.service';
import {
  AddGrnLineDto,
  AppointmentDto,
  AssignPutawayDto,
  CancelGrnDto,
  CloseExpectationDto,
  CompletePutawayDto,
  CreateExpectationDto,
  CreateGrnDto,
  CreatePutawayRuleDto,
  GrnDecisionDto,
  ImportExpectationsDto,
  LabelsQuery,
  ListExpectationsQuery,
  ListGrnsQuery,
  ListPutawayQuery,
  ListPutawayRulesQuery,
  ListQcQuery,
  PurchaseOrderApprovedDto,
  QcResultDto,
  UpdateGrnLineDto,
  UpdatePutawayRuleDto,
  UploadFileDto,
} from './inbound.dto';
import { PutawayService } from './putaway.service';
import { QcService } from './qc.service';

/** P5 inbound (task.md §8.3): expectations, GRNs, QC, put-away, rules, photos. */
@Controller('wms')
export class InboundController {
  constructor(
    private readonly expectations: ExpectationsService,
    private readonly grns: GrnsService,
    private readonly qc: QcService,
    private readonly putaway: PutawayService,
    private readonly files: FilesService,
  ) {}

  // ---------------------------------------------------------------- expectations
  @Get('inbound/expectations')
  @RequirePermission('wms.read')
  listExpectations(@RequestCtx() ctx: Ctx, @Query() q: ListExpectationsQuery) {
    return this.expectations.list(ctx, q);
  }

  @Get('inbound/expectations/:id')
  @RequirePermission('wms.read')
  getExpectation(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.expectations.get(ctx, id);
  }

  @Post('inbound/expectations')
  @RequirePermission('wms.inbound.receive')
  createExpectation(@RequestCtx() ctx: Ctx, @Body() dto: CreateExpectationDto) {
    return this.expectations.create(ctx, dto);
  }

  @Post('inbound/expectations/import')
  @RequirePermission('wms.inbound.receive')
  importExpectations(@RequestCtx() ctx: Ctx, @Body() dto: ImportExpectationsDto) {
    return this.expectations.import(ctx, dto);
  }

  @Post('inbound/expectations/:id/appointment')
  @RequirePermission('wms.inbound.receive')
  appointment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AppointmentDto,
  ) {
    return this.expectations.appointment(ctx, id, dto);
  }

  @Post('inbound/expectations/:id/close')
  @RequirePermission('wms.inbound.post_grn')
  closeExpectation(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseExpectationDto,
  ) {
    return this.expectations.close(ctx, id, dto);
  }

  @Post('inbound/expectations/mark-overdue')
  @RequirePermission('wms.inbound.post_grn')
  async markOverdue(@RequestCtx() ctx: Ctx) {
    return { updated: await this.expectations.markOverdue(ctx.organisationId) };
  }

  /** Books stub (P5-INT-01) until Books publishes `books.purchase_order.approved`. */
  @Post('integrations/books/purchase-order-approved')
  @RequirePermission('wms.setup.manage')
  purchaseOrderApproved(@RequestCtx() ctx: Ctx, @Body() dto: PurchaseOrderApprovedDto) {
    return this.expectations.onPurchaseOrderApproved(ctx, dto);
  }

  // ---------------------------------------------------------------- GRNs
  @Get('grns')
  @RequirePermission('wms.read')
  listGrns(@RequestCtx() ctx: Ctx, @Query() q: ListGrnsQuery) {
    return this.grns.list(ctx, q);
  }

  @Get('grns/:id')
  @RequirePermission('wms.read')
  getGrn(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.grns.get(ctx, id);
  }

  @Post('grns')
  @RequirePermission('wms.inbound.receive')
  createGrn(@RequestCtx() ctx: Ctx, @Body() dto: CreateGrnDto) {
    return this.grns.create(ctx, dto);
  }

  @Post('grns/:id/lines')
  @RequirePermission('wms.inbound.receive')
  addLine(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddGrnLineDto,
  ) {
    return this.grns.addLine(ctx, id, dto);
  }

  @Patch('grns/:id/lines/:lineId')
  @RequirePermission('wms.inbound.receive')
  updateLine(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: UpdateGrnLineDto,
  ) {
    return this.grns.updateLine(ctx, id, lineId, dto);
  }

  /** Ends counting and books the receipt (named in the spec's API list). */
  @Post('grns/:id/send-to-qc')
  @RequirePermission('wms.inbound.receive')
  sendToQc(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.grns.completeCount(ctx, id);
  }

  @Post('grns/:id/excess/approve')
  @RequirePermission('wms.stock.approve_adjustment')
  approveExcess(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GrnDecisionDto,
  ) {
    return this.grns.decideExcess(ctx, id, true, dto.note);
  }

  @Post('grns/:id/excess/reject')
  @RequirePermission('wms.stock.approve_adjustment')
  rejectExcess(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GrnDecisionDto,
  ) {
    return this.grns.decideExcess(ctx, id, false, dto.note);
  }

  @Post('grns/:id/post')
  @RequirePermission('wms.inbound.post_grn')
  postGrn(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.grns.post(ctx, id);
  }

  @Post('grns/:id/cancel')
  @RequirePermission('wms.inbound.post_grn')
  cancelGrn(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelGrnDto,
  ) {
    return this.grns.cancel(ctx, id, dto.reason);
  }

  @Post('grns/:id/labels')
  @RequirePermission('wms.read')
  async labels(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: LabelsQuery,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.grns.labels(ctx, id, q.format ?? 'html');
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('X-Label-Count', String(out.count));
    res.send(out.body);
  }

  // ---------------------------------------------------------------- QC
  @Get('qc')
  @RequirePermission('wms.read')
  listQc(@RequestCtx() ctx: Ctx, @Query() q: ListQcQuery) {
    return this.qc.list(ctx, q);
  }

  @Post('qc/:grnLineId/result')
  @RequirePermission('wms.inbound.qc')
  qcResult(
    @RequestCtx() ctx: Ctx,
    @Param('grnLineId', ParseUUIDPipe) grnLineId: string,
    @Body() dto: QcResultDto,
  ) {
    return this.qc.result(ctx, grnLineId, dto);
  }

  // ---------------------------------------------------------------- put-away
  @Get('putaway')
  @RequirePermission('wms.read')
  listPutaway(@RequestCtx() ctx: Ctx, @Query() q: ListPutawayQuery) {
    return this.putaway.list(ctx, q);
  }

  @Get('putaway/:id')
  @RequirePermission('wms.read')
  getPutaway(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.putaway.get(ctx, id);
  }

  @Post('putaway/:id/assign')
  @RequirePermission('wms.putaway.execute')
  assignPutaway(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignPutawayDto,
  ) {
    return this.putaway.assign(ctx, id, dto);
  }

  @Post('putaway/:id/suggest')
  @RequirePermission('wms.putaway.execute')
  resuggest(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.putaway.resuggest(ctx, id);
  }

  @Post('putaway/:id/complete')
  @RequirePermission('wms.putaway.execute')
  completePutaway(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompletePutawayDto,
  ) {
    return this.putaway.complete(ctx, id, dto);
  }

  @Get('rules/putaway')
  @RequirePermission('wms.read')
  listRules(@RequestCtx() ctx: Ctx, @Query() q: ListPutawayRulesQuery) {
    return this.putaway.listRules(ctx, q);
  }

  @Post('rules/putaway')
  @RequirePermission('wms.setup.manage')
  createRule(@RequestCtx() ctx: Ctx, @Body() dto: CreatePutawayRuleDto) {
    return this.putaway.createRule(ctx, dto);
  }

  @Patch('rules/putaway/:id')
  @RequirePermission('wms.setup.manage')
  updateRule(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePutawayRuleDto,
  ) {
    return this.putaway.updateRule(ctx, id, dto);
  }

  // ---------------------------------------------------------------- files
  @Post('files')
  @RequirePermission('wms.read')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  upload(
    @RequestCtx() ctx: Ctx,
    @UploadedFile() file: UploadedBlob | undefined,
    @Body() dto: UploadFileDto,
  ) {
    return this.files.upload(ctx, file, dto);
  }

  @Get('files/:id')
  @RequirePermission('wms.read')
  async download(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const out = await this.files.download(ctx, id);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(out.body);
  }
}
