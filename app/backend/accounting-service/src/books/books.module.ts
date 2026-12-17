import {
  BankAccountsController,
  BankingSettingsController,
  BankReconciliationsController,
  BankRulesController,
  BankTransactionsController,
  BankTransfersController,
  LoansController,
} from '../banking/banking.controller';
import { BankAccountsService } from '../banking/bank-accounts.service';
import { BankReconciliationsService } from '../banking/bank-reconciliations.service';
import { BankTransactionsService } from '../banking/bank-transactions.service';
import { BankingSupport } from '../banking/banking-support.service';
import {
  BankAccount,
  BankActionLog,
  BankClearing,
  BankingSettings,
  BankReconciliation,
  BankRule,
  BankStatementImport,
  BankTransaction,
  Loan,
  LoanInstallment,
} from '../banking/banking.entities';
import { LoansService } from '../banking/loans.service';
import {
  BillsController,
  ExpensesController,
  PaymentRunsController,
  PaymentsMadeController,
  PurchaseOrdersController,
  PurchaseSettingsController,
  ReceivesController,
  VendorCreditsController,
} from '../purchases/purchases.controller';
import { BillsService } from '../purchases/bills.service';
import { ExpensesService } from '../purchases/expenses.service';
import { PayablesService } from '../purchases/payables.service';
import { PaymentRunsService } from '../purchases/payment-runs.service';
import { PaymentsMadeService } from '../purchases/payments-made.service';
import { PurchaseBuilder } from '../purchases/purchase-builder';
import { PurchaseOrdersService } from '../purchases/purchase-orders.service';
import {
  Bill,
  BillLine,
  BillReceiveMatch,
  Expense,
  LandedCostAllocation,
  PayableApplication,
  PaymentMade,
  PaymentRun,
  PaymentRunItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseReceive,
  PurchaseReceiveLine,
  PurchaseSettings,
  VendorCredit,
  VendorCreditLine,
} from '../purchases/purchases.entities';
import { ReceivesService } from '../purchases/receives.service';
import { VendorCreditsService } from '../purchases/vendor-credits.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgContext } from '../common/org-context.service';
import { LegalEntitiesController } from '../legal-entities/legal-entities.controller';
import { LegalEntitiesService } from '../legal-entities/legal-entities.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { Journal, JournalLine } from '../ledger/entities/journal.entity';
import { NumberingCounter, NumberingSeries } from '../ledger/entities/numbering.entity';
import { FiscalYear, Period, PeriodEvent } from '../ledger/entities/period.entity';
import { JournalsService } from '../ledger/journals.service';
import {
  AccountsController,
  JournalsController,
  LedgerController,
  PeriodsController,
} from '../ledger/ledger.controller';
import { NumberingService } from '../ledger/numbering.service';
import { PeriodsService } from '../ledger/periods.service';
import { PostingController } from '../posting/posting.controller';
import { InboxEvent, PostingException, PostingRule } from '../posting/posting.entities';
import { PostingService } from '../posting/posting.service';
import { ReportsController } from '../reports/reports.controller';
import { ReportsService } from '../reports/reports.service';
import { FinancialReportsService } from '../reports/financial-reports.service';
import { ReportLibraryService } from '../reports/report-library.service';
import { ReportSchedulesScheduler } from '../reports/report-schedules.scheduler';
import { REPORT_ENTITIES } from '../reports/report-views.entities';
import { APP_GUARD } from '@nestjs/core';
import { AuditController } from '../audit/audit.controller';
import { AUDIT_ENTITIES } from '../audit/audit.entities';
import { AuditService } from '../audit/audit.service';
import { AuditorGuard } from '../audit/auditor.guard';
import { LedgerQueryService } from '../ledger/ledger-query.service';
import {
  JournalTemplatesController,
  RecurringJournalsController,
} from '../recurring/recurring.controller';
import { JournalTemplate, RecurringProfile, RecurringRun } from '../recurring/recurring.entities';
import { RecurringScheduler } from '../recurring/recurring.scheduler';
import { PartitionsScheduler } from '../ledger/partitions.scheduler';
import { RecurringService } from '../recurring/recurring.service';
import { ContactsController, ItemsController } from '../contacts/contacts.controller';
import { Contact, Item } from '../contacts/contacts.entities';
import { ContactsService } from '../contacts/contacts.service';
import { ItemsService } from '../contacts/items.service';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { InvoicesController } from '../invoices/invoices.controller';
import { InvoicesService } from '../invoices/invoices.service';
import { SalesBuilder } from '../sales/sales-builder';
import {
  MessagesController,
  PdfController,
  RemindersController,
  StatementsController,
  TransferController,
} from '../documents/documents.controller';
import {
  MessageTemplateRow,
  OutboundMessage,
  ReminderLog,
  ReminderRule,
} from '../documents/messaging.entities';
import { MESSAGE_SENDER, MessagingService, NoProviderSender } from '../documents/messaging.service';
import { PdfService } from '../documents/pdf.service';
import { PrintService } from '../documents/print.service';
import { RemindersService } from '../documents/reminders.service';
import { StatementsService } from '../documents/statements.service';
import { TransferService } from '../documents/transfer.service';
import { RecurringInvoice } from '../sales/recurring-invoices.entities';
import { RecurringInvoicesScheduler } from '../sales/recurring-invoices.scheduler';
import { RecurringInvoicesService } from '../sales/recurring-invoices.service';
import {
  RecurringInvoicesController,
  SalesDocumentsController,
} from '../sales/sales-documents.controller';
import { SalesDocument, SalesDocumentLine } from '../sales/sales-documents.entities';
import { SalesDocumentsService } from '../sales/sales-documents.service';
import { CreditNotesService } from '../receivables/credit-notes.service';
import { PaymentsReceivedService } from '../receivables/payments-received.service';
import {
  CreditNotesController,
  PaymentsReceivedController,
  ReceivablesController,
} from '../receivables/receivables.controller';
import {
  CreditNote,
  CreditNoteLine,
  PaymentReceived,
  ReceivableApplication,
} from '../receivables/receivables.entities';
import { ReceivablesService } from '../receivables/receivables.service';
import { GstService } from '../tax/gst.service';
import { GstController, TaxRatesController, TdsController } from '../tax/tax.controller';
import {
  GstRegistration,
  TaxRate,
  TaxSettings,
  TdsCertificate,
  TdsDeduction,
} from '../tax/tax.entities';
import { TaxRatesService } from '../tax/tax-rates.service';
import { TdsService } from '../tax/tds.service';
import { TdsReturnsService } from '../tax/tds-returns.service';
import { EInvoiceService } from '../gst/einvoice.service';
import { GstAdapter } from '../gst/gst-adapter';
import {
  EInvoiceController,
  GstReturnsController,
  TdsReturnsController,
} from '../gst/gst-compliance.controller';
import { GST_COMPLIANCE_ENTITIES } from '../gst/gst-compliance.entities';
import { CloseController } from '../close/close.controller';
import { CLOSE_ENTITIES } from '../close/close.entities';
import { CloseService } from '../close/close.service';
import { TieOutsService } from '../close/tie-outs.service';
import { OpeningController } from '../opening/opening.controller';
import { OPENING_ENTITIES } from '../opening/opening.entities';
import { OpeningService } from '../opening/opening.service';
import { TallyController } from '../tally/tally.controller';
import { TALLY_ENTITIES } from '../tally/tally.entities';
import { TallyService } from '../tally/tally.service';
import { FxController } from '../fx/fx.controller';
import { FX_ENTITIES } from '../fx/fx.entities';
import { FxService } from '../fx/fx.service';
import { AutomationController } from '../automation/automation.controller';
import { AutomationService } from '../automation/automation.service';
import { EventDocumentsService } from '../automation/event-documents.service';
import { EVENT_DOCUMENTS } from '../posting/posting.service';
import { GstReturnsService } from '../gst/gst-returns.service';
import { GstSupport } from '../gst/gst-support.service';
import { Gstr2bService } from '../gst/gstr2b.service';

/** Every `books.*` table, for TypeORM and the CLI data source. */
export const BOOKS_ENTITIES = [
  LegalEntity,
  Account,
  FiscalYear,
  Period,
  PeriodEvent,
  NumberingSeries,
  NumberingCounter,
  Journal,
  JournalLine,
  PostingRule,
  InboxEvent,
  PostingException,
  JournalTemplate,
  RecurringProfile,
  RecurringRun,
  GstRegistration,
  TaxRate,
  TaxSettings,
  TdsCertificate,
  TdsDeduction,
  Contact,
  Item,
  Invoice,
  InvoiceLine,
  PaymentReceived,
  CreditNote,
  CreditNoteLine,
  ReceivableApplication,
  SalesDocument,
  SalesDocumentLine,
  RecurringInvoice,
  MessageTemplateRow,
  OutboundMessage,
  ReminderRule,
  ReminderLog,
  PurchaseSettings,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseReceive,
  PurchaseReceiveLine,
  Bill,
  BillLine,
  BillReceiveMatch,
  LandedCostAllocation,
  VendorCredit,
  VendorCreditLine,
  PaymentMade,
  PayableApplication,
  Expense,
  PaymentRun,
  PaymentRunItem,
  BankingSettings,
  BankAccount,
  BankStatementImport,
  BankRule,
  BankReconciliation,
  BankTransaction,
  BankClearing,
  Loan,
  LoanInstallment,
  BankActionLog,
  ...GST_COMPLIANCE_ENTITIES,
  ...FX_ENTITIES,
  ...REPORT_ENTITIES,
  ...AUDIT_ENTITIES,
  ...CLOSE_ENTITIES,
  ...OPENING_ENTITIES,
  ...TALLY_ENTITIES,
];

/**
 * Books (Spec 3): ledger core (B1), tax engine (B2), contacts and items (B3a), invoices (B3b),
 * payments received and credit notes (B3c), estimates, sales orders, challans and
 * recurring invoices (B3d), PDFs, statements, sending, reminders, import/export (B3e),
 * purchases: orders, goods received, bills, vendor credits, payments made, expenses, payment runs (B4),
 * banking: accounts, statement imports, matching, rules, reconciliation, transfers, loans (B5),
 * GST and compliance outputs: GSTR-1, GSTR-3B, 2B, ITC, RCM, e-invoice, e-way bill, TDS challans,
 * 26Q, 26AS, TCS (B6); automatic postings from OMS, WMS and Recon, control tie-outs, period
 * close, foreign currency, opening balances and Tally (B7). Areas stay in their own folders
 * (legal-entities, ledger, posting, recurring, reports); later phases add tax, sales, purchases,
 * banking, gst and close next to them.
 */
@Module({
  imports: [TypeOrmModule.forFeature(BOOKS_ENTITIES)],
  controllers: [
    LegalEntitiesController,
    AccountsController,
    PeriodsController,
    JournalsController,
    PostingController,
    ReportsController,
    AuditController,
    LedgerController,
    JournalTemplatesController,
    RecurringJournalsController,
    GstController,
    TaxRatesController,
    TdsController,
    ContactsController,
    ItemsController,
    InvoicesController,
    PaymentsReceivedController,
    CreditNotesController,
    ReceivablesController,
    SalesDocumentsController,
    RecurringInvoicesController,
    PdfController,
    StatementsController,
    MessagesController,
    RemindersController,
    TransferController,
    PurchaseOrdersController,
    ReceivesController,
    BillsController,
    VendorCreditsController,
    PaymentsMadeController,
    ExpensesController,
    PaymentRunsController,
    PurchaseSettingsController,
    BankAccountsController,
    BankTransactionsController,
    BankReconciliationsController,
    BankRulesController,
    BankTransfersController,
    LoansController,
    BankingSettingsController,
    GstReturnsController,
    EInvoiceController,
    TdsReturnsController,
    AutomationController,
    FxController,
    CloseController,
    OpeningController,
    TallyController,
  ],
  providers: [
    OrgContext,
    LegalEntitiesService,
    AccountsService,
    PeriodsService,
    NumberingService,
    JournalsService,
    PostingService,
    ReportsService,
    FinancialReportsService,
    ReportLibraryService,
    ReportSchedulesScheduler,
    AuditService,
    { provide: APP_GUARD, useClass: AuditorGuard },
    LedgerQueryService,
    RecurringService,
    RecurringScheduler,
    PartitionsScheduler,
    TaxRatesService,
    GstService,
    TdsService,
    ContactsService,
    ItemsService,
    InvoicesService,
    SalesBuilder,
    ReceivablesService,
    PaymentsReceivedService,
    CreditNotesService,
    SalesDocumentsService,
    RecurringInvoicesService,
    RecurringInvoicesScheduler,
    PdfService,
    PrintService,
    StatementsService,
    MessagingService,
    { provide: MESSAGE_SENDER, useClass: NoProviderSender },
    RemindersService,
    TransferService,
    PurchaseBuilder,
    PayablesService,
    BillsService,
    VendorCreditsService,
    PaymentsMadeService,
    ReceivesService,
    PurchaseOrdersService,
    ExpensesService,
    PaymentRunsService,
    BankingSupport,
    BankAccountsService,
    BankTransactionsService,
    BankReconciliationsService,
    LoansService,
    GstAdapter,
    GstSupport,
    GstReturnsService,
    Gstr2bService,
    EInvoiceService,
    TdsReturnsService,
    AutomationService,
    FxService,
    CloseService,
    TieOutsService,
    OpeningService,
    TallyService,
    EventDocumentsService,
    { provide: EVENT_DOCUMENTS, useExisting: EventDocumentsService },
  ],
  exports: [
    JournalsService,
    AccountsService,
    PeriodsService,
    PostingService,
    LedgerQueryService,
    GstService,
    TdsService,
    ContactsService,
    ItemsService,
    InvoicesService,
    ReceivablesService,
    PaymentsReceivedService,
    CreditNotesService,
  ],
})
export class BooksModule {}
