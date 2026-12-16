import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { BusinessRuleException } from '../common/books-errors';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import {
  CreateReminderRuleDto,
  DraftQuery,
  EntityQuery,
  ExportQuery,
  ImportDto,
  ListMessagesQuery,
  RunRemindersDto,
  SaveTemplateDto,
  SendMessageDto,
  StatementQuery,
  StopRemindersDto,
  UpdateReminderRuleDto,
} from './documents.dto';
import { MessagingService } from './messaging.service';
import { PrintableKind, PrintService } from './print.service';
import { RemindersService } from './reminders.service';
import { StatementsService } from './statements.service';
import { TEMPLATE_KEYS, TemplateKey } from './templates';
import {
  EXPORT_KINDS,
  ExportKind,
  IMPORT_KINDS,
  ImportKind,
  TransferService,
} from './transfer.service';

function file(res: Response, bytes: Buffer | string, type: string, name: string): StreamableFile {
  res.set({
    'Content-Type': type,
    'Content-Disposition': `inline; filename="${name.replace(/"/g, '')}"`,
    'Cache-Control': 'no-store',
  });
  return new StreamableFile(typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes);
}

/** PDFs of documents (B3e): GET /books/{invoices|credit-notes|sales-documents|payments-received}/:id/pdf. */
@ApiTags('Books · PDFs')
@Controller('books')
export class PdfController {
  constructor(private readonly print: PrintService) {}

  @Get('invoices/:id/pdf')
  @ApiProduces('application/pdf')
  invoice(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.send(res, org, 'invoice', id);
  }

  @Get('credit-notes/:id/pdf')
  @ApiProduces('application/pdf')
  creditNote(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.send(res, org, 'credit_note', id);
  }

  /** Estimate, sales order or delivery challan. */
  @Get('sales-documents/:id/pdf')
  @ApiProduces('application/pdf')
  salesDocument(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.send(res, org, 'sales_document', id);
  }

  /** Payment receipt. */
  @Get('payments-received/:id/pdf')
  @ApiProduces('application/pdf')
  receipt(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.send(res, org, 'payment_receipt', id);
  }

  private async send(res: Response, org: string, kind: PrintableKind, id: string) {
    const printed = await this.print.print(org, kind, id);
    return file(res, printed.bytes, 'application/pdf', printed.fileName);
  }
}

@ApiTags('Books · Statements')
@Controller('books/statements')
export class StatementsController {
  constructor(private readonly statements: StatementsService) {}

  /** Opening balance, every movement with a running balance, closing balance, ageing. */
  @Get(':customerId')
  get(
    @OrganisationId() org: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Query() q: StatementQuery,
  ) {
    return this.statements.get(org, q.entityId, customerId, q.from, q.to);
  }

  @Get(':customerId/pdf')
  @ApiProduces('application/pdf')
  async pdf(
    @OrganisationId() org: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Query() q: StatementQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.statements.pdfOf(org, q.entityId, customerId, q.from, q.to);
    return file(res, out.bytes, 'application/pdf', out.fileName);
  }

  /** CSV that opens in Excel. */
  @Get(':customerId/csv')
  @ApiProduces('text/csv')
  async csv(
    @OrganisationId() org: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Query() q: StatementQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.statements.csvOf(org, q.entityId, customerId, q.from, q.to);
    return file(res, out.text, 'text/csv; charset=utf-8', out.fileName);
  }
}

@ApiTags('Books · Sending')
@Controller('books')
export class MessagesController {
  constructor(private readonly messaging: MessagingService) {}

  /** What the send dialog starts with (customer's address, filled-in template). */
  @Get('messages/draft')
  draft(@OrganisationId() org: string, @Query() q: DraftQuery) {
    return this.messaging.draft(org, q);
  }

  /**
   * Records the message in the sending log and hands it over for delivery. Until email and
   * WhatsApp delivery is connected (platform notification service) it stays `queued`.
   */
  @Post('messages')
  send(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: SendMessageDto) {
    return this.messaging.send(org, dto, actor);
  }

  @Get('messages')
  list(@OrganisationId() org: string, @Query() q: ListMessagesQuery) {
    return this.messaging.list(org, q);
  }

  @Get('message-templates')
  templates(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.messaging.templates(org, q.entityId);
  }

  @Put('message-templates/:key')
  saveTemplate(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('key') key: string,
    @Body() dto: SaveTemplateDto,
  ) {
    return this.messaging.saveTemplate(org, dto.entityId, templateKey(key), dto, actor);
  }

  /** Back to the default wording. */
  @Delete('message-templates/:key')
  resetTemplate(@OrganisationId() org: string, @Param('key') key: string, @Query() q: EntityQuery) {
    return this.messaging.resetTemplate(org, q.entityId, templateKey(key));
  }
}

@ApiTags('Books · Payment reminders')
@Controller('books')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get('reminder-rules')
  rules(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.reminders.rules(org, q.entityId);
  }

  @Post('reminder-rules')
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateReminderRuleDto,
  ) {
    return this.reminders.createRule(org, dto, actor);
  }

  @Patch('reminder-rules/:id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReminderRuleDto,
  ) {
    return this.reminders.updateRule(org, id, dto);
  }

  @Delete('reminder-rules/:id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.deleteRule(org, id);
  }

  /** Sends the reminders due today now (the daily run does it at 08:15 India time). */
  @Post('reminders/run')
  run(@OrganisationId() org: string, @Body() dto: RunRemindersDto) {
    return this.reminders.runFor(org, dto.entityId, dto.asOf);
  }

  @Get('invoices/:id/reminders')
  log(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.log(org, id);
  }

  @Post('invoices/:id/reminders/stop')
  stop(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StopRemindersDto,
  ) {
    return this.reminders.setStopped(org, id, true, dto.reason);
  }

  @Post('invoices/:id/reminders/resume')
  resume(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.setStopped(org, id, false);
  }
}

@ApiTags('Books · Import and export')
@Controller('books')
export class TransferController {
  constructor(private readonly transfer: TransferService) {}

  /** invoices, payments, credit_notes, customers, items as CSV (opens in Excel). */
  @Get('exports/:kind')
  @ApiProduces('text/csv')
  async export(
    @OrganisationId() org: string,
    @Param('kind') kind: string,
    @Query() q: ExportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!(EXPORT_KINDS as readonly string[]).includes(kind))
      throw new BusinessRuleException('export.kind', `Exports: ${EXPORT_KINDS.join(', ')}`);
    const out = await this.transfer.export(org, kind as ExportKind, q);
    return file(res, out.text, 'text/csv; charset=utf-8', out.fileName);
  }

  /** The CSV to fill in: right headers and one example line. */
  @Get('imports/:kind/template')
  @ApiProduces('text/csv')
  template(@Param('kind') kind: string, @Res({ passthrough: true }) res: Response) {
    const out = this.transfer.template(importKind(kind));
    return file(res, out.text, 'text/csv; charset=utf-8', out.fileName);
  }

  /** `commit: false` checks every row and saves nothing; `commit: true` imports. */
  @Post('imports/:kind')
  @HttpCode(200)
  import(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('kind') kind: string,
    @Body() dto: ImportDto,
  ) {
    return this.transfer.import(org, importKind(kind), dto, actor);
  }
}

function templateKey(key: string): TemplateKey {
  if (!(TEMPLATE_KEYS as readonly string[]).includes(key))
    throw new BusinessRuleException('template.key', `Templates: ${TEMPLATE_KEYS.join(', ')}`);
  return key as TemplateKey;
}

function importKind(kind: string): ImportKind {
  if (!(IMPORT_KINDS as readonly string[]).includes(kind))
    throw new BusinessRuleException('import.kind', `Imports: ${IMPORT_KINDS.join(', ')}`);
  return kind as ImportKind;
}
