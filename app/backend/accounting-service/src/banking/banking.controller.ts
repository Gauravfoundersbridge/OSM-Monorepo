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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { BankAccountsService } from './bank-accounts.service';
import { BankReconciliationsService } from './bank-reconciliations.service';
import { BankTransactionsService } from './bank-transactions.service';
import {
  BankingSettingsDto,
  BulkActionDto,
  CategoriseDto,
  CreateBankAccountDto,
  CreateBankRuleDto,
  CreateLoanDto,
  CreateTransferDto,
  EntityQuery,
  ExcludeDto,
  ImportStatementDto,
  ListEntriesQuery,
  ListTransactionsQuery,
  LoanEmiDto,
  MakePaymentDto,
  ManualTransactionDto,
  MatchEntriesDto,
  ReceivePaymentDto,
  StartReconciliationDto,
  TransferDto,
  UndoReconciliationDto,
  UpdateBankAccountDto,
  UpdateBankRuleDto,
  UpdateReconciliationDto,
} from './banking.dto';
import { LoansService } from './loans.service';

@ApiTags('Books · Banking')
@Controller('books/bank-accounts')
export class BankAccountsController {
  constructor(
    private readonly accounts: BankAccountsService,
    private readonly reconciliations: BankReconciliationsService,
  ) {}

  /** Cards: books balance, bank balance (last statement line), difference, uncategorised count. */
  @Get()
  list(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.accounts.list(org, q.entityId);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.get(org, id);
  }

  /** A bank, cash, card or wallet account; makes its ledger account unless one is given. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateBankAccountDto,
  ) {
    return this.accounts.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBankAccountDto,
  ) {
    return this.accounts.update(org, id, dto, actor);
  }

  /** Upload a statement (CSV text). `preview: true` only reads it; duplicates are never added. */
  @Post(':id/statements')
  importStatement(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImportStatementDto,
  ) {
    return this.accounts.importStatement(org, id, dto, actor);
  }

  /** Import log. */
  @Get(':id/statements')
  imports(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.imports(org, id);
  }

  /** Statement lines with suggestions (uncategorised ones) and what each was matched to. */
  @Get(':id/transactions')
  transactions(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ListTransactionsQuery,
  ) {
    return this.accounts.transactions(org, id, q);
  }

  /** A line typed in (cash accounts, or a line missing from a statement). */
  @Post(':id/transactions')
  addTransaction(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ManualTransactionDto,
  ) {
    return this.accounts.addTransaction(org, id, dto, actor);
  }

  /** Book entries on this account not yet matched to a bank line. */
  @Get(':id/entries')
  entries(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ListEntriesQuery,
  ) {
    return this.accounts.entries(org, id, q);
  }

  @Get(':id/reconciliations')
  reconciliationsOf(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reconciliations.list(org, id);
  }

  /** Starts a reconciliation up to a statement date with the statement's closing balance. */
  @Post(':id/reconciliations')
  startReconciliation(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StartReconciliationDto,
  ) {
    return this.reconciliations.start(org, id, dto, actor);
  }
}

@ApiTags('Books · Banking')
@Controller('books/bank-transactions')
export class BankTransactionsController {
  constructor(
    private readonly accounts: BankAccountsService,
    private readonly txns: BankTransactionsService,
  ) {}

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.transaction(org, id);
  }

  /** Confirm each line's rule suggestion, or exclude many lines; results per line. */
  @Post('bulk')
  bulk(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: BulkActionDto) {
    return this.txns.bulk(org, dto, actor);
  }

  /** Match to book entries already on this account (they must add up to the line). */
  @Post(':id/match')
  match(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MatchEntriesDto,
  ) {
    return this.txns.match(org, id, dto, actor);
  }

  /** Money in from a customer: records the payment received against invoices, or as advance. */
  @Post(':id/receive-payment')
  receivePayment(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceivePaymentDto,
  ) {
    return this.txns.receivePayment(org, id, dto, actor);
  }

  /** Money out to a vendor: records the payment made against bills, or as advance. */
  @Post(':id/make-payment')
  makePayment(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MakePaymentDto,
  ) {
    return this.txns.makePayment(org, id, dto, actor);
  }

  /** To one or more accounts (split); GST on money out makes an expense with input tax. */
  @Post(':id/categorise')
  categorise(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoriseDto,
  ) {
    return this.txns.categorise(org, id, dto, actor);
  }

  @Post(':id/transfer')
  transfer(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferDto,
  ) {
    return this.txns.transfer(org, id, dto, actor);
  }

  @Post(':id/loan-emi')
  loanEmi(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LoanEmiDto,
  ) {
    return this.txns.loanEmi(org, id, dto, actor);
  }

  @Post(':id/exclude')
  exclude(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExcludeDto,
  ) {
    return this.txns.exclude(org, id, dto, actor);
  }

  @Post(':id/restore')
  restore(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.txns.restore(org, id, actor);
  }

  /** Undo while the period is open and the line is not reconciled. */
  @Post(':id/unmatch')
  unmatch(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.txns.unmatch(org, id, actor);
  }
}

@ApiTags('Books · Banking')
@Controller('books/bank-reconciliations')
export class BankReconciliationsController {
  constructor(private readonly reconciliations: BankReconciliationsService) {}

  /** Entries with ticks, cleared balance, difference and the uncleared items (the report). */
  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reconciliations.get(org, id);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReconciliationDto,
  ) {
    return this.reconciliations.update(org, id, dto);
  }

  /** Only at a zero difference; the ticked entries are then locked. */
  @Post(':id/complete')
  complete(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reconciliations.complete(org, id, actor);
  }

  @Post(':id/undo')
  undo(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UndoReconciliationDto,
  ) {
    return this.reconciliations.undo(org, id, dto.reason, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reconciliations.remove(org, id);
  }
}

@ApiTags('Books · Banking')
@Controller('books/bank-rules')
export class BankRulesController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.accounts.rules(org, q.entityId);
  }

  @Post()
  create(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: CreateBankRuleDto) {
    return this.accounts.createRule(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBankRuleDto,
  ) {
    return this.accounts.updateRule(org, id, dto);
  }

  /** A rule that already suggested lines is switched off instead. */
  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.deleteRule(org, id);
  }
}

@ApiTags('Books · Banking')
@Controller('books/bank-transfers')
export class BankTransfersController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.accounts.transfers(org, q.entityId);
  }

  /** Dr the account it went to, Cr the one it came from; both bank lines match it later. */
  @Post()
  create(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: CreateTransferDto) {
    return this.accounts.transfer(org, dto, actor);
  }
}

@ApiTags('Books · Banking')
@Controller('books/loans')
export class LoansController {
  constructor(private readonly loans: LoansService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.loans.list(org, q.entityId);
  }

  /** The EMI and schedule a loan would get (nothing saved). */
  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: CreateLoanDto) {
    return this.loans.preview(dto);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.loans.get(org, id);
  }

  @Post()
  create(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: CreateLoanDto) {
    return this.loans.create(org, dto, actor);
  }
}

@ApiTags('Books · Banking')
@Controller('books/banking-settings')
export class BankingSettingsController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  get(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.accounts.settings(org, q.entityId);
  }

  @Put()
  save(@OrganisationId() org: string, @ActorId() actor: string, @Body() dto: BankingSettingsDto) {
    return this.accounts.saveSettings(org, dto, actor);
  }
}
