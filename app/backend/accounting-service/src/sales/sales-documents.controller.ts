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
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { InvoiceView } from '../invoices/invoices.service';
import {
  CreateRecurringInvoiceDto,
  ListRecurringInvoicesQuery,
  UpdateRecurringInvoiceDto,
} from './recurring-invoices.dto';
import {
  RecurringInvoiceRow,
  RecurringInvoicesService,
  RecurringInvoiceView,
} from './recurring-invoices.service';
import {
  ConvertToInvoiceDto,
  CreateSalesDocumentDto,
  ListSalesDocumentsQuery,
  StatusNoteDto,
  UpdateSalesDocumentDto,
} from './sales-documents.dto';
import {
  SalesDocumentPage,
  SalesDocumentsService,
  SalesDocumentView,
} from './sales-documents.service';

/** Estimates, sales orders and delivery challans: `kind` picks which (B3d). */
@ApiTags('Books · Estimates, sales orders, challans')
@Controller('books/sales-documents')
export class SalesDocumentsController {
  constructor(private readonly docs: SalesDocumentsService) {}

  /** `kind` = estimate | sales_order | challan; `status` = a display status tab (with counts). */
  @Get()
  list(
    @OrganisationId() org: string,
    @Query() query: ListSalesDocumentsQuery,
  ): Promise<SalesDocumentPage> {
    return this.docs.list(org, query);
  }

  @Get(':id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SalesDocumentView> {
    return this.docs.get(org, id);
  }

  /** A draft; `issue: true` numbers it at once (estimate sent, order confirmed, challan issued). */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateSalesDocumentDto,
  ): Promise<SalesDocumentView> {
    return this.docs.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalesDocumentDto,
  ): Promise<SalesDocumentView> {
    return this.docs.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.docs.remove(org, id);
  }

  /** Numbers a draft: estimate → sent, sales order → confirmed, challan → issued. */
  @Post(':id/issue')
  issue(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SalesDocumentView> {
    return this.docs.issue(org, id, actor);
  }

  @Post(':id/accept')
  accept(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.docs.accept(org, id);
  }

  @Post(':id/decline')
  decline(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.docs.decline(org, id, dto.note);
  }

  /** Sales orders and challans: nothing more will be invoiced. */
  @Post(':id/close')
  close(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.docs.close(org, id, dto.note);
  }

  @Post(':id/reopen')
  reopen(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.docs.reopen(org, id);
  }

  /** Sales orders with no invoices. */
  @Post(':id/cancel')
  cancel(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.docs.cancel(org, id, dto.note);
  }

  /** Challans: the goods came back (approval not taken, job work done). */
  @Post(':id/mark-returned')
  markReturned(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.docs.markReturned(org, id, dto.note);
  }

  /** Makes an invoice (draft unless `post`); orders and challans may be invoiced in part. */
  @Post(':id/convert-to-invoice')
  convertToInvoice(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertToInvoiceDto,
  ): Promise<InvoiceView> {
    return this.docs.convertToInvoice(org, id, dto, actor);
  }

  /** Estimates: a draft sales order with the same lines. */
  @Post(':id/convert-to-sales-order')
  convertToSalesOrder(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SalesDocumentView> {
    return this.docs.convertToSalesOrder(org, id, actor);
  }
}

@ApiTags('Books · Recurring invoices')
@Controller('books/recurring-invoices')
export class RecurringInvoicesController {
  constructor(private readonly recurring: RecurringInvoicesService) {}

  @Get()
  list(
    @OrganisationId() org: string,
    @Query() query: ListRecurringInvoicesQuery,
  ): Promise<RecurringInvoiceRow[]> {
    return this.recurring.list(org, query);
  }

  /** With the invoices it made (latest 50). */
  @Get(':id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RecurringInvoiceView> {
    return this.recurring.get(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateRecurringInvoiceDto,
  ): Promise<RecurringInvoiceView> {
    return this.recurring.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecurringInvoiceDto,
  ): Promise<RecurringInvoiceView> {
    return this.recurring.update(org, id, dto);
  }

  /** Only while it has made no invoices; otherwise stop it. */
  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.recurring.remove(org, id);
  }

  @Post(':id/pause')
  pause(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.pause(org, id);
  }

  /** Skips the dates missed while paused. */
  @Post(':id/resume')
  resume(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.resume(org, id);
  }

  @Post(':id/stop')
  stop(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.stop(org, id);
  }

  /** Makes the invoices due up to today now (normally the daily run does). */
  @Post(':id/run')
  runNow(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.runNow(org, id);
  }
}
