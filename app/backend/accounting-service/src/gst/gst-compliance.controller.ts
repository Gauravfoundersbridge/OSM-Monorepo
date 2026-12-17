import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { TdsReturnsService } from '../tax/tds-returns.service';
import { EInvoiceService } from './einvoice.service';
import {
  AllocateDto,
  BulkIrnDto,
  CalendarQuery,
  CancelDto,
  CreateChallanDto,
  DeductionsQuery,
  DocumentRefDto,
  EDocsQuery,
  EwayDto,
  EwayQuery,
  ExtendDto,
  FyQuery,
  Gstr2bActionDto,
  Import26asDto,
  Import2bDto,
  ItcAdjustmentDto,
  Link26asDto,
  Link2bDto,
  MarkFiledDto,
  PartBDto,
  PeriodDto,
  PeriodQuery,
  PrepareGstr3bDto,
  QuarterQuery,
  RecordEwayDto,
  RecordIrnDto,
  ReturnsQuery,
  TcsQuery,
  VoidDto,
} from './gst-compliance.dto';
import { GstReturnsService } from './gst-returns.service';
import { Gstr2bService } from './gstr2b.service';

function download(res: Response, content: string, type: string, name: string): StreamableFile {
  res.set({
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"`,
    'Cache-Control': 'no-store',
  });
  return new StreamableFile(Buffer.from(content, 'utf8'));
}

/** GST returns, 2B, ITC and reverse charge (B6, docs/accounting/21-b6-gst-compliance.md). */
@ApiTags('Books · GST returns')
@Controller('books/gst')
export class GstReturnsController {
  constructor(
    private readonly returns: GstReturnsService,
    private readonly gstr2b: Gstr2bService,
  ) {}

  @Get('returns')
  list(@OrganisationId() org: string, @Query() q: ReturnsQuery) {
    return this.returns.list(org, q.entityId, q.gstRegistrationId, q.returnType);
  }

  @Get('returns/:id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.returns.get(org, id);
  }

  /** GSTR-1 JSON in the offline tool's schema, as a file. */
  @Get('returns/:id/json')
  async json(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.returns.download(org, id);
    return download(res, f.content, 'application/json', f.fileName);
  }

  /** Builds (or rebuilds, until filed) GSTR-1 of a GSTIN and month (quarter's last month under QRMP). */
  @Post('returns/gstr1')
  prepareGstr1(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: PeriodDto) {
    return this.returns.prepareGstr1(org, dto.gstRegistrationId, dto.period, actor);
  }

  @Post('returns/gstr3b')
  prepareGstr3b(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: PrepareGstr3bDto,
  ) {
    return this.returns.prepareGstr3b(org, dto, actor);
  }

  /** Records the ARN. GSTR-1 locks the period's sales documents; GSTR-3B posts the set-off journal. */
  @Post('returns/:id/file')
  file(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkFiledDto,
  ) {
    return this.returns.markFiled(org, id, dto, actor);
  }

  @Get('calendar')
  calendar(@OrganisationId() org: string, @Query() q: CalendarQuery) {
    return this.returns.calendar(org, q.entityId, q.date);
  }

  // ---------- 2B ----------

  /** Uploads the GSTR-2B JSON from the portal and matches it to bills. */
  @Post('gstr2b/import')
  import2b(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: Import2bDto) {
    return this.gstr2b.import(org, dto, actor);
  }

  @Get('gstr2b')
  view2b(@OrganisationId() org: string, @Query() q: PeriodQuery) {
    return this.gstr2b.view(org, q.gstRegistrationId, q.period);
  }

  @Post('gstr2b/entries/:id/action')
  act(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Gstr2bActionDto,
  ) {
    return this.gstr2b.act(org, id, dto.action, dto.note, actor);
  }

  @Post('gstr2b/entries/:id/link')
  link(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Link2bDto,
  ) {
    return this.gstr2b.link(org, id, dto.billId, actor);
  }

  // ---------- ITC and reverse charge ----------

  @Get('itc')
  itc(@OrganisationId() org: string, @Query() q: PeriodQuery) {
    return this.gstr2b.itcRegister(org, q.gstRegistrationId, q.period);
  }

  @Post('itc')
  adjust(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: ItcAdjustmentDto) {
    return this.gstr2b.adjust(org, dto, actor);
  }

  @Post('itc/:id/void')
  voidItc(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.gstr2b.voidAdjustment(org, id, dto.reason, actor);
  }

  @Get('rcm')
  rcm(@OrganisationId() org: string, @Query() q: PeriodQuery) {
    return this.gstr2b.rcmRegister(org, q.gstRegistrationId, q.period);
  }

  @Post('rcm/self-invoices')
  selfInvoices(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: PeriodDto) {
    return this.gstr2b.generateSelfInvoices(org, dto.gstRegistrationId, dto.period, actor);
  }
}

/** E-invoices (IRN) and e-way bills (B6). */
@ApiTags('Books · E-invoice and e-way bill')
@Controller('books/gst')
export class EInvoiceController {
  constructor(private readonly einvoices: EInvoiceService) {}

  /** Whether a GSP (or the TEST stand-in) is connected. */
  @Get('einvoices/status')
  status() {
    return this.einvoices.status();
  }

  @Get('einvoices')
  list(@OrganisationId() org: string, @Query() q: EDocsQuery) {
    return this.einvoices.list(org, q.entityId, q.from, q.to, q.status);
  }

  /** IRP JSON of a document and what would fail, for the IRP bulk tool. */
  @Get('einvoices/json')
  payload(@OrganisationId() org: string, @Query() q: DocumentRefDto) {
    return this.einvoices.payload(org, q);
  }

  @Post('einvoices/generate')
  generate(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: DocumentRefDto) {
    return this.einvoices.generate(org, dto, actor);
  }

  @Post('einvoices/bulk')
  bulk(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: BulkIrnDto) {
    return this.einvoices.generateMany(org, dto.documents, actor);
  }

  /** Records an IRN made on the IRP portal or with its bulk tool. */
  @Post('einvoices/record')
  record(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: RecordIrnDto) {
    return this.einvoices.record(org, dto, actor);
  }

  @Post('einvoices/:id/cancel')
  cancel(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ) {
    return this.einvoices.cancel(org, id, dto, actor);
  }

  @Get('eway-bills/candidates')
  candidates(@OrganisationId() org: string, @Query() q: EDocsQuery) {
    return this.einvoices.candidates(org, q.entityId, q.from, q.to);
  }

  @Get('eway-bills')
  listEway(@OrganisationId() org: string, @Query() q: EwayQuery) {
    return this.einvoices.listEway(org, q.entityId, q.from, q.to);
  }

  @Post('eway-bills/json')
  ewayPayload(@OrganisationId() org: string, @Body() dto: EwayDto) {
    return this.einvoices.ewayPayload(org, dto);
  }

  @Post('eway-bills')
  generateEway(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: EwayDto) {
    return this.einvoices.generateEway(org, dto, actor);
  }

  @Post('eway-bills/record')
  recordEway(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: RecordEwayDto) {
    return this.einvoices.recordEway(org, dto, actor);
  }

  @Post('eway-bills/:id/part-b')
  partB(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PartBDto,
  ) {
    return this.einvoices.partB(org, id, dto, actor);
  }

  @Post('eway-bills/:id/extend')
  extend(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExtendDto,
  ) {
    return this.einvoices.extend(org, id, dto, actor);
  }

  @Post('eway-bills/:id/cancel')
  cancelEway(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ) {
    return this.einvoices.cancelEway(org, id, dto);
  }
}

/** TDS challans, Form 26Q data, 26AS and TCS (B6). */
@ApiTags('Books · TDS returns')
@Controller('books/tds')
export class TdsReturnsController {
  constructor(private readonly tds: TdsReturnsService) {}

  /** Deductions with TDS of a year (and quarter), with the challan that paid each. */
  @Get('payable')
  payable(@OrganisationId() org: string, @Query() q: DeductionsQuery) {
    return this.tds.deductions(org, q.entityId, q.fy, q.quarter, q.unallocated === 'true');
  }

  @Get('challans')
  challans(@OrganisationId() org: string, @Query() q: FyQuery) {
    return this.tds.challans(org, q.entityId, q.fy);
  }

  @Post('challans')
  createChallan(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateChallanDto,
  ) {
    return this.tds.createChallan(org, dto, actor);
  }

  @Post('challans/:id/allocate')
  allocate(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AllocateDto,
  ) {
    return this.tds.allocate(org, id, dto);
  }

  @Post('challans/:id/void')
  voidChallan(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.tds.voidChallan(org, id, dto.reason, actor);
  }

  /** Form 26Q data for the return utility: two CSV files and what to fix first. */
  @Get('form26q')
  form26q(@OrganisationId() org: string, @Query() q: QuarterQuery) {
    return this.tds.form26q(org, q.entityId, q.fy, q.quarter);
  }

  @Post('form26as/import')
  import26as(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: Import26asDto) {
    return this.tds.import26as(org, dto, actor);
  }

  @Get('form26as')
  list26as(@OrganisationId() org: string, @Query() q: FyQuery) {
    return this.tds.list26as(org, q.entityId, q.fy);
  }

  @Post('form26as/:id/link')
  link26as(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Link26asDto,
  ) {
    return this.tds.link26as(org, id, dto.contactId);
  }

  @Get('tcs')
  tcs(@OrganisationId() org: string, @Query() q: TcsQuery) {
    return this.tds.tcsRegister(org, q.entityId, q.from, q.to);
  }
}
