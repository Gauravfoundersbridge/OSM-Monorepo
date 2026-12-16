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
import { BillsService } from './bills.service';
import { ExpensesService } from './expenses.service';
import { PayablesService } from './payables.service';
import { PaymentRunsService } from './payment-runs.service';
import { PaymentsMadeService } from './payments-made.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import {
  ApplyToBillsDto,
  CancelRunDto,
  ConvertPurchaseOrderDto,
  CreateBillDto,
  CreateExpenseDto,
  CreatePaymentMadeDto,
  CreatePaymentRunDto,
  CreatePurchaseOrderDto,
  CreateReceiveDto,
  CreateVendorCreditDto,
  EntityQuery,
  ListBillsQuery,
  ListExpensesQuery,
  ListPaymentRunsQuery,
  ListPaymentsMadeQuery,
  ListPurchaseOrdersQuery,
  ListReceivesQuery,
  ListVendorCreditsQuery,
  PayRunDto,
  PostBillDto,
  PurchaseSettingsDto,
  StatusNoteDto,
  UndoDto,
  UpdateBillDto,
  UpdatePurchaseOrderDto,
  UpdateVendorCreditDto,
  VendorQuery,
  VendorRefundDto,
  VoidDto,
} from './purchases.dto';
import { ReceivesService } from './receives.service';
import { VendorCreditsService } from './vendor-credits.service';

@ApiTags('Books · Purchase orders')
@Controller('books/purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  /** Tabs: draft, issued, partially_received, received, partially_billed, billed, closed, cancelled. */
  @Get()
  list(@OrganisationId() org: string, @Query() q: ListPurchaseOrdersQuery) {
    return this.orders.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(org, id);
  }

  /** A draft; `issue: true` numbers it at once. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePurchaseOrderDto,
  ) {
    return this.orders.create(org, dto, actor);
  }

  /** Drafts, and issued orders with nothing received or billed yet. */
  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseOrderDto,
  ) {
    return this.orders.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.remove(org, id);
  }

  /** issue (numbers it), close, reopen, cancel (nothing received or billed). */
  @Post(':id/:action(issue|close|reopen|cancel)')
  action(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.orders.action(org, id, action, dto.note);
  }

  /** Records the goods received (default: everything still to come). */
  @Post(':id/receive')
  receive(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertPurchaseOrderDto,
  ) {
    return this.orders.receive(org, id, dto, actor);
  }

  /** A draft bill for what is received (or ordered services) and not yet billed. */
  @Post(':id/convert-to-bill')
  bill(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertPurchaseOrderDto,
  ) {
    return this.orders.bill(org, id, dto, actor);
  }
}

@ApiTags('Books · Goods received')
@Controller('books/purchase-receives')
export class ReceivesController {
  constructor(private readonly receives: ReceivesService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: ListReceivesQuery) {
    return this.receives.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.receives.get(org, id);
  }

  /**
   * Goods received (posted at once: Dr Inventory, Cr GRNI). The warehouse sends
   * `source: "wms"` and its GRN id as `externalId`; sending the same receipt again returns the
   * one already booked with `alreadyRecorded: true` (HTTP 200 instead of 201).
   */
  @Post()
  async create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateReceiveDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const view = await this.receives.create(org, dto, actor);
    if (view.alreadyRecorded) res.status(200);
    return view;
  }

  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.receives.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Bills')
@Controller('books/bills')
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  /** Tabs: draft, open, overdue, partially_paid, paid, void; `dueBy`, `msme`, search, dates. */
  @Get()
  list(@OrganisationId() org: string, @Query() q: ListBillsQuery) {
    return this.bills.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.bills.get(org, id);
  }

  /** A draft (vendor and item defaults, GST, TDS section); `post: true` also posts it. */
  @Post()
  create(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: CreateBillDto) {
    return this.bills.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBillDto,
  ) {
    return this.bills.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.bills.remove(org, id);
  }

  /** Books the bill: three-way match, TDS, GRNI and landed cost, one journal. */
  @Post(':id/post')
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostBillDto,
  ) {
    return this.bills.post(org, id, dto, actor);
  }

  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.bills.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Vendor credits')
@Controller('books/vendor-credits')
export class VendorCreditsController {
  constructor(private readonly credits: VendorCreditsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: ListVendorCreditsQuery) {
    return this.credits.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.credits.get(org, id);
  }

  /** With `billId` and no lines, copies the bill's lines. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateVendorCreditDto,
  ) {
    return this.credits.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendorCreditDto,
  ) {
    return this.credits.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.credits.remove(org, id);
  }

  @Post(':id/post')
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.credits.post(org, id, actor);
  }

  @Post(':id/apply')
  apply(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyToBillsDto,
  ) {
    return this.credits.apply(org, id, dto, actor);
  }

  /** The vendor paid the credit back to us. */
  @Post(':id/refund')
  refund(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorRefundDto,
  ) {
    return this.credits.refund(org, id, dto, actor);
  }

  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.credits.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Payments made')
@Controller('books')
export class PaymentsMadeController {
  constructor(
    private readonly payments: PaymentsMadeService,
    private readonly payables: PayablesService,
  ) {}

  @Get('payments-made')
  list(@OrganisationId() org: string, @Query() q: ListPaymentsMadeQuery) {
    return this.payments.list(org, q);
  }

  @Get('payments-made/:id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(org, id);
  }

  /** Posted at once; pays the oldest bills first unless `allocations` are given. */
  @Post('payments-made')
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePaymentMadeDto,
  ) {
    return this.payments.create(org, dto, actor);
  }

  @Post('payments-made/:id/apply')
  apply(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyToBillsDto,
  ) {
    return this.payments.apply(org, id, dto, actor);
  }

  /** The vendor returned an advance. */
  @Post('payments-made/:id/refund')
  refund(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorRefundDto,
  ) {
    return this.payments.refund(org, id, dto, actor);
  }

  @Post('payments-made/:id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.payments.void(org, id, dto.reason, actor);
  }

  /** A payment or vendor credit taken off a bill (or a vendor refund reversed). */
  @Post('payable-applications/:id/undo')
  undo(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UndoDto,
  ) {
    return this.payables.undo(org, id, dto.date, actor);
  }

  /** Unused advances and vendor credits of a vendor. */
  @Get('vendor-credits-available')
  credits(@OrganisationId() org: string, @Query() q: VendorQuery) {
    return this.payables.credits(org, q.entityId, q.vendorId);
  }
}

@ApiTags('Books · Expenses')
@Controller('books/expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: ListExpensesQuery) {
    return this.expenses.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(org, id);
  }

  @Post()
  create(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(org, dto, actor);
  }

  @Post(':id/void')
  void(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.expenses.void(org, id, dto.reason, actor);
  }
}

@ApiTags('Books · Payment runs')
@Controller('books/payment-runs')
export class PaymentRunsController {
  constructor(private readonly runs: PaymentRunsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: ListPaymentRunsQuery) {
    return this.runs.list(org, q);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(org, id);
  }

  /** The bills to pay, or every open bill due by `dueBy`. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePaymentRunDto,
  ) {
    return this.runs.create(org, dto, actor);
  }

  /** By someone other than the person who made it (once logins exist). */
  @Post(':id/approve')
  approve(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.runs.approve(org, id, actor);
  }

  /** CSV for the bank's bulk payment upload (one row per vendor; NEFT or RTGS). */
  @Get(':id/bank-file')
  @ApiProduces('text/csv')
  async bankFile(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.runs.bankFile(org, id);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${out.fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(Buffer.from(out.text, 'utf8'));
  }

  /** Records one payment per vendor against the run's bills. */
  @Post(':id/pay')
  pay(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayRunDto,
  ) {
    return this.runs.pay(org, id, dto, actor);
  }

  @Post(':id/cancel')
  cancel(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelRunDto,
  ) {
    return this.runs.cancel(org, id, dto.reason);
  }
}

@ApiTags('Books · Purchase settings')
@Controller('books/purchase-settings')
export class PurchaseSettingsController {
  constructor(private readonly bills: BillsService) {}

  /** Three-way match: price and quantity tolerance, receipt required before billing goods. */
  @Get()
  get(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.bills.getSettings(org, q.entityId);
  }

  @Put()
  save(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: PurchaseSettingsDto) {
    if (!dto.entityId)
      throw new BusinessRuleException('purchase_settings.entity', 'entityId is required');
    return this.bills.saveSettings(org, dto, actor);
  }
}
