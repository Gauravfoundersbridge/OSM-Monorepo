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
import { CreditNotePage, CreditNotesService, CreditNoteView } from './credit-notes.service';
import { PaymentPage, PaymentsReceivedService, PaymentView } from './payments-received.service';
import {
  ApplyCreditDto,
  CreateCreditNoteDto,
  CreatePaymentDto,
  CustomerCreditsQuery,
  ListCreditNotesQuery,
  ListPaymentsQuery,
  RefundDto,
  UndoApplicationDto,
  UpdateCreditNoteDto,
  VoidDto,
} from './receivables.dto';
import { ApplicationView, CustomerCredits, ReceivablesService } from './receivables.service';

@ApiTags('Books · Payments received')
@Controller('books/payments-received')
export class PaymentsReceivedController {
  constructor(private readonly payments: PaymentsReceivedService) {}

  /** Tabs: posted, void, unapplied (with counts); search and dates. */
  @Get()
  list(@OrganisationId() org: string, @Query() query: ListPaymentsQuery): Promise<PaymentPage> {
    return this.payments.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<PaymentView> {
    return this.payments.get(org, id);
  }

  /** Records and posts a payment. No `allocations`: oldest due first; `[]`: all as advance. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePaymentDto,
  ): Promise<PaymentView> {
    return this.payments.create(org, dto, actor);
  }

  /** Applies the unapplied amount (advance) to invoices. */
  @Post(':id/apply')
  apply(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyCreditDto,
  ): Promise<PaymentView> {
    return this.payments.apply(org, id, dto, actor);
  }

  /** Pays the unapplied amount back to the customer. */
  @Post(':id/refund')
  refund(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundDto,
  ): Promise<PaymentView> {
    return this.payments.refund(org, id, dto, actor);
  }

  /** Reverses the payment; its invoices are owed again. Refused while a refund stands. */
  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ): Promise<PaymentView> {
    return this.payments.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Credit notes')
@Controller('books/credit-notes')
export class CreditNotesController {
  constructor(private readonly notes: CreditNotesService) {}

  /** Tabs: draft, open (credit left), closed, void (with counts); search and dates. */
  @Get()
  list(
    @OrganisationId() org: string,
    @Query() query: ListCreditNotesQuery,
  ): Promise<CreditNotePage> {
    return this.notes.list(org, query);
  }

  @Get(':id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CreditNoteView> {
    return this.notes.get(org, id);
  }

  /** Saves a draft. With `invoiceId` and no lines, the invoice's lines are copied. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateCreditNoteDto,
  ): Promise<CreditNoteView> {
    return this.notes.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCreditNoteDto,
  ): Promise<CreditNoteView> {
    return this.notes.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notes.remove(org, id);
  }

  /** Numbers it, writes its journal and puts the credit on the invoice. */
  @Post(':id/post')
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CreditNoteView> {
    return this.notes.post(org, id, actor);
  }

  @Post(':id/apply')
  apply(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyCreditDto,
  ): Promise<CreditNoteView> {
    return this.notes.apply(org, id, dto, actor);
  }

  @Post(':id/refund')
  refund(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundDto,
  ): Promise<CreditNoteView> {
    return this.notes.refund(org, id, dto, actor);
  }

  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ): Promise<CreditNoteView> {
    return this.notes.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Receivables')
@Controller('books/receivables')
export class ReceivablesController {
  constructor(private readonly receivables: ReceivablesService) {}

  /** A customer's spare credit: unapplied payments and open credit notes. */
  @Get('credits')
  credits(
    @OrganisationId() org: string,
    @Query() query: CustomerCreditsQuery,
  ): Promise<CustomerCredits> {
    return this.receivables.credits(org, query.entityId, query.customerId);
  }

  /** Takes back one application, refund or write-off (with a journal). */
  @Post('applications/:id/undo')
  undo(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UndoApplicationDto,
  ): Promise<ApplicationView> {
    return this.receivables.undo(org, id, dto.date, actor);
  }
}
