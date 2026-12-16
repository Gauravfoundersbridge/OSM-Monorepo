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
import {
  CreateInvoiceDto,
  ListInvoicesQuery,
  PostInvoiceDto,
  UpdateInvoiceDto,
  VoidInvoiceDto,
} from './invoice.dto';
import { WriteOffDto } from '../receivables/receivables.dto';
import { InvoicePage, InvoicesService, InvoiceView } from './invoices.service';

@ApiTags('Books · Invoices')
@Controller('books/invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  /** Tabs: draft, unpaid, overdue, partially_paid, paid, void (with counts); search and dates. */
  @Get()
  list(@OrganisationId() org: string, @Query() query: ListInvoicesQuery): Promise<InvoicePage> {
    return this.invoices.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<InvoiceView> {
    return this.invoices.get(org, id);
  }

  /** Saves a draft (customer and item defaults, GST); `post: true` also posts it. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateInvoiceDto,
  ): Promise<InvoiceView> {
    return this.invoices.create(org, dto, actor);
  }

  /** Changes a draft; send the `version` you read. */
  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInvoiceDto,
  ): Promise<InvoiceView> {
    return this.invoices.update(org, id, dto);
  }

  /** Drafts only. */
  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.invoices.remove(org, id);
  }

  /** Numbers the invoice and writes its journal (credit hold, credit limit, GST and period checked). */
  @Post(':id/post')
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostInvoiceDto,
  ): Promise<InvoiceView> {
    return this.invoices.post(org, id, dto, actor);
  }

  /** Reverses the journal and marks the invoice void (only without payments). */
  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidInvoiceDto,
  ): Promise<InvoiceView> {
    return this.invoices.void(org, id, dto.reason, actor);
  }

  /** New draft with the same customer and lines, dated today. */
  @Post(':id/clone')
  clone(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceView> {
    return this.invoices.clone(org, id, actor);
  }

  @Post(':id/mark-sent')
  markSent(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceView> {
    return this.invoices.markSent(org, id);
  }

  /** Writes off what is left to Bad debts (undo via /books/receivables/applications/:id/undo). */
  @Post(':id/write-off')
  writeOff(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WriteOffDto,
  ): Promise<InvoiceView> {
    return this.invoices.writeOff(org, id, dto, actor);
  }
}
