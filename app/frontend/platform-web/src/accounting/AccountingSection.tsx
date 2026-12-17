import { useMemo, useState } from 'react';
import { BooksSidebar } from './components/BooksSidebar';
import { crumbsFor } from './menu';
import { useRail } from './useRail';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorList, Loading } from '../shared/ui';
import { useAsync } from '../shared/useAsync';
import { listEntities } from './api';
import { ENTITY_STORAGE_KEY, EntityContext, EntityState } from './entityContext';
import { AccountsPage } from './pages/AccountsPage';
import { ContactDetailPage } from './contacts/pages/ContactDetailPage';
import { ContactFormPage } from './contacts/pages/ContactFormPage';
import { ContactsPage } from './contacts/pages/ContactsPage';
import { ItemsPage } from './contacts/pages/ItemsPage';
import { InvoiceDetailPage } from './invoices/pages/InvoiceDetailPage';
import { InvoiceFormPage } from './invoices/pages/InvoiceFormPage';
import { InvoicesPage } from './invoices/pages/InvoicesPage';
import { ExceptionsPage } from './pages/ExceptionsPage';
import { ImportExportPage } from './documents/pages/ImportExportPage';
import { MessageTemplatesPage } from './documents/pages/MessageTemplatesPage';
import { ReminderRulesPage } from './documents/pages/ReminderRulesPage';
import { SendingLogPage } from './documents/pages/SendingLogPage';
import {
  RecurringInvoiceDetailPage,
  RecurringInvoiceFormPage,
  RecurringInvoicesPage,
} from './salesdocs/pages/RecurringInvoicePages';
import { SalesDocDetailPage } from './salesdocs/pages/SalesDocDetailPage';
import { SalesDocFormPage } from './salesdocs/pages/SalesDocFormPage';
import { SalesDocsPage } from './salesdocs/pages/SalesDocsPage';
import { BankAccountFormPage } from './banking/pages/BankAccountFormPage';
import { BankAccountPage } from './banking/pages/BankAccountPage';
import { BankingPage } from './banking/pages/BankingPage';
import { BankingSettingsPage } from './banking/pages/BankingSettingsPage';
import { BankRulesPage } from './banking/pages/BankRulesPage';
import { LoanDetailPage, LoanFormPage, LoansPage } from './banking/pages/LoanPages';
import { ReconcileAccountPage } from './banking/pages/ReconcileAccountPage';
import { ReconciliationPage } from './banking/pages/ReconciliationPage';
import { StatementImportPage } from './banking/pages/StatementImportPage';
import { TransfersPage } from './banking/pages/TransfersPage';
import { BillDetailPage } from './purchases/pages/BillDetailPage';
import { BillFormPage } from './purchases/pages/BillFormPage';
import { BillsPage } from './purchases/pages/BillsPage';
import { ExpenseDetailPage } from './purchases/pages/ExpenseDetailPage';
import { ExpenseFormPage } from './purchases/pages/ExpenseFormPage';
import { ExpensesPage } from './purchases/pages/ExpensesPage';
import { PaymentMadeDetailPage } from './purchases/pages/PaymentMadeDetailPage';
import { PaymentMadeFormPage } from './purchases/pages/PaymentMadeFormPage';
import { PaymentsMadePage } from './purchases/pages/PaymentsMadePage';
import { PaymentRunDetailPage } from './purchases/pages/PaymentRunDetailPage';
import { PaymentRunFormPage } from './purchases/pages/PaymentRunFormPage';
import { PaymentRunsPage } from './purchases/pages/PaymentRunsPage';
import { PurchaseOrderDetailPage } from './purchases/pages/PurchaseOrderDetailPage';
import { PurchaseOrderFormPage } from './purchases/pages/PurchaseOrderFormPage';
import { PurchaseOrdersPage } from './purchases/pages/PurchaseOrdersPage';
import { PurchaseSettingsPage } from './purchases/pages/PurchaseSettingsPage';
import { ReceiveDetailPage } from './purchases/pages/ReceiveDetailPage';
import { ReceiveFormPage } from './purchases/pages/ReceiveFormPage';
import { ReceivesPage } from './purchases/pages/ReceivesPage';
import { VendorCreditDetailPage } from './purchases/pages/VendorCreditDetailPage';
import { VendorCreditFormPage } from './purchases/pages/VendorCreditFormPage';
import { VendorCreditsPage } from './purchases/pages/VendorCreditsPage';
import { CreditNoteDetailPage } from './receivables/pages/CreditNoteDetailPage';
import { CreditNoteFormPage } from './receivables/pages/CreditNoteFormPage';
import { CreditNotesPage } from './receivables/pages/CreditNotesPage';
import { PaymentDetailPage } from './receivables/pages/PaymentDetailPage';
import { PaymentFormPage } from './receivables/pages/PaymentFormPage';
import { PaymentsPage } from './receivables/pages/PaymentsPage';
import { GeneralLedgerPage } from './pages/GeneralLedgerPage';
import { JournalDetailPage } from './pages/JournalDetailPage';
import { JournalFormPage } from './pages/JournalFormPage';
import { JournalsPage } from './pages/JournalsPage';
import { OverviewPage } from './pages/OverviewPage';
import { PeriodsPage } from './pages/PeriodsPage';
import { RecurringDetailPage } from './pages/RecurringDetailPage';
import { RecurringFormPage } from './pages/RecurringFormPage';
import { RecurringPage } from './pages/RecurringPage';
import { SetupPage } from './pages/SetupPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { TrialBalancePage } from './pages/TrialBalancePage';
import { EInvoicesPage } from './gst/pages/EInvoicesPage';
import { EwayBillsPage } from './gst/pages/EwayBillsPage';
import { FilingCalendarPage } from './gst/pages/FilingCalendarPage';
import { Form26asPage } from './gst/pages/Form26asPage';
import { Form26qPage } from './gst/pages/Form26qPage';
import { Gstr1Page } from './gst/pages/Gstr1Page';
import { Gstr2bPage } from './gst/pages/Gstr2bPage';
import { Gstr3bPage } from './gst/pages/Gstr3bPage';
import { ItcRegisterPage } from './gst/pages/ItcRegisterPage';
import { RcmPage } from './gst/pages/RcmPage';
import { TcsRegisterPage } from './gst/pages/TcsRegisterPage';
import { TdsChallansPage } from './gst/pages/TdsChallansPage';
import { GstRegistrationsPage } from './tax/pages/GstRegistrationsPage';
import { TaxCalculatorPage } from './tax/pages/TaxCalculatorPage';
import { TaxRatesPage } from './tax/pages/TaxRatesPage';
import { TdsCertificatesPage } from './tax/pages/TdsCertificatesPage';
import { TdsRegisterPage } from './tax/pages/TdsRegisterPage';
import { TdsSettingsPage } from './tax/pages/TdsSettingsPage';
import { TdsThresholdsPage } from './tax/pages/TdsThresholdsPage';
import { AutomationPage } from './automation/AutomationPage';
import { CloseMonthsPage } from './close/pages/CloseMonthsPage';
import { ClosePeriodPage } from './close/pages/ClosePeriodPage';
import { TieOutsPage } from './close/pages/TieOutsPage';
import { ExchangeRatesPage } from './fx/pages/ExchangeRatesPage';
import { RevaluationsPage } from './fx/pages/RevaluationsPage';
import { OpeningDetailPage } from './opening/pages/OpeningDetailPage';
import { OpeningListPage } from './opening/pages/OpeningListPage';
import { TallyImportPage } from './tally/pages/TallyImportPage';
import { TallyPage } from './tally/pages/TallyPage';
import { ReportsHomePage } from './reports/pages/ReportsHomePage';
import { ReportViewerPage } from './reports/pages/ReportViewerPage';
import { SchedulesPage } from './reports/pages/SchedulesPage';
import { AuditorBanner } from './audit/AuditorBanner';
import { AuditPage } from './audit/pages/AuditPage';
import { installViewAs } from './audit/viewAs';

installViewAs();
import './accounting.css';

/** Routes under /accounting (Books, Spec 3). */
export function AccountingSection(): JSX.Element {
  const { pathname } = useLocation();
  const [rail, toggleRail] = useRail();
  const entities = useAsync(listEntities, 'entities');
  const [selectedId, setSelectedId] = useState(
    () => localStorage.getItem(ENTITY_STORAGE_KEY) ?? '',
  );

  /** After a company is created: show it (SetupPage stored its id) and reload the list. */
  const onCreated = () => {
    setSelectedId(localStorage.getItem(ENTITY_STORAGE_KEY) ?? '');
    entities.reload();
  };

  const state = useMemo<EntityState | null>(() => {
    const list = entities.data ?? [];
    const entity = list.find((e) => e.id === selectedId) ?? list[0];
    if (!entity) return null;
    return {
      entities: list,
      entity,
      select: (id: string) => {
        localStorage.setItem(ENTITY_STORAGE_KEY, id);
        setSelectedId(id);
      },
      reload: entities.reload,
    };
  }, [entities.data, entities.reload, selectedId]);

  if (entities.loading && !entities.data)
    return (
      <main className="accounting books-solo">
        <Loading what="books" />
      </main>
    );
  if (entities.errors.length)
    return (
      <main className="accounting books-solo">
        <h1>Accounting</h1>
        <ErrorList errors={entities.errors} />
      </main>
    );
  if (!state)
    return (
      <main className="accounting books-solo">
        <SetupPage onCreated={onCreated} first />
      </main>
    );

  return (
    <EntityContext.Provider value={state}>
      <div className={`accounting books${rail ? ' collapsed' : ''}`}>
        <BooksSidebar rail={rail} onToggleRail={toggleRail} />
        <div className="books-main">
          <header className="books-header">
            <label className="books-company">
              <span>Company</span>
              <select value={state.entity.id} onChange={(e) => state.select(e.target.value)}>
                {state.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <Link className="books-add" to="/accounting/setup">
              + Add company
            </Link>
            <span className="spacer" />
            <span className="books-env">Local dev · auth off</span>
          </header>
          <main className="books-content" key={state.entity.id}>
            <div className="books-page" key={pathname}>
              <AuditorBanner />
              <Breadcrumb pathname={pathname} />
              <Routes>
                <Route index element={<OverviewPage />} />
                <Route path="setup" element={<SetupPage onCreated={onCreated} />} />
                <Route path="items" element={<ItemsPage />} />
                <Route path="customers" element={<ContactsPage kind="customer" />} />
                <Route path="customers/new" element={<ContactFormPage kind="customer" />} />
                <Route path="customers/:id" element={<ContactDetailPage kind="customer" />} />
                <Route path="customers/:id/edit" element={<ContactFormPage kind="customer" />} />
                <Route path="invoices" element={<InvoicesPage />} />
                <Route path="invoices/new" element={<InvoiceFormPage />} />
                <Route path="invoices/:id" element={<InvoiceDetailPage />} />
                <Route path="invoices/:id/edit" element={<InvoiceFormPage />} />
                <Route
                  path="estimates"
                  element={<SalesDocsPage key="estimate" kind="estimate" />}
                />
                <Route
                  path="estimates/new"
                  element={<SalesDocFormPage key="estimate" kind="estimate" />}
                />
                <Route
                  path="estimates/:id"
                  element={<SalesDocDetailPage key="estimate" kind="estimate" />}
                />
                <Route
                  path="estimates/:id/edit"
                  element={<SalesDocFormPage key="estimate" kind="estimate" />}
                />
                <Route
                  path="sales-orders"
                  element={<SalesDocsPage key="sales_order" kind="sales_order" />}
                />
                <Route
                  path="sales-orders/new"
                  element={<SalesDocFormPage key="sales_order" kind="sales_order" />}
                />
                <Route
                  path="sales-orders/:id"
                  element={<SalesDocDetailPage key="sales_order" kind="sales_order" />}
                />
                <Route
                  path="sales-orders/:id/edit"
                  element={<SalesDocFormPage key="sales_order" kind="sales_order" />}
                />
                <Route
                  path="delivery-challans"
                  element={<SalesDocsPage key="challan" kind="challan" />}
                />
                <Route
                  path="delivery-challans/new"
                  element={<SalesDocFormPage key="challan" kind="challan" />}
                />
                <Route
                  path="delivery-challans/:id"
                  element={<SalesDocDetailPage key="challan" kind="challan" />}
                />
                <Route
                  path="delivery-challans/:id/edit"
                  element={<SalesDocFormPage key="challan" kind="challan" />}
                />
                <Route path="recurring-invoices" element={<RecurringInvoicesPage />} />
                <Route path="recurring-invoices/new" element={<RecurringInvoiceFormPage />} />
                <Route path="recurring-invoices/:id" element={<RecurringInvoiceDetailPage />} />
                <Route path="recurring-invoices/:id/edit" element={<RecurringInvoiceFormPage />} />
                <Route path="payments-received" element={<PaymentsPage />} />
                <Route path="payments-received/new" element={<PaymentFormPage />} />
                <Route path="payments-received/:id" element={<PaymentDetailPage />} />
                <Route path="credit-notes" element={<CreditNotesPage />} />
                <Route path="credit-notes/new" element={<CreditNoteFormPage />} />
                <Route path="credit-notes/:id" element={<CreditNoteDetailPage />} />
                <Route path="credit-notes/:id/edit" element={<CreditNoteFormPage />} />
                <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
                <Route path="purchase-orders/new" element={<PurchaseOrderFormPage />} />
                <Route path="purchase-orders/:id" element={<PurchaseOrderDetailPage />} />
                <Route path="purchase-orders/:id/edit" element={<PurchaseOrderFormPage />} />
                <Route path="purchase-receives" element={<ReceivesPage />} />
                <Route path="purchase-receives/new" element={<ReceiveFormPage />} />
                <Route path="purchase-receives/:id" element={<ReceiveDetailPage />} />
                <Route path="bills" element={<BillsPage />} />
                <Route path="bills/new" element={<BillFormPage />} />
                <Route path="bills/:id" element={<BillDetailPage />} />
                <Route path="bills/:id/edit" element={<BillFormPage />} />
                <Route path="payments-made" element={<PaymentsMadePage />} />
                <Route path="payments-made/new" element={<PaymentMadeFormPage />} />
                <Route path="payments-made/:id" element={<PaymentMadeDetailPage />} />
                <Route path="vendor-credits" element={<VendorCreditsPage />} />
                <Route path="vendor-credits/new" element={<VendorCreditFormPage />} />
                <Route path="vendor-credits/:id" element={<VendorCreditDetailPage />} />
                <Route path="vendor-credits/:id/edit" element={<VendorCreditFormPage />} />
                <Route path="expenses" element={<ExpensesPage />} />
                <Route path="expenses/new" element={<ExpenseFormPage />} />
                <Route path="expenses/:id" element={<ExpenseDetailPage />} />
                <Route path="payment-runs" element={<PaymentRunsPage />} />
                <Route path="payment-runs/new" element={<PaymentRunFormPage />} />
                <Route path="payment-runs/:id" element={<PaymentRunDetailPage />} />
                <Route path="purchase-settings" element={<PurchaseSettingsPage />} />
                <Route path="vendors" element={<ContactsPage kind="vendor" />} />
                <Route path="vendors/new" element={<ContactFormPage kind="vendor" />} />
                <Route path="vendors/:id" element={<ContactDetailPage kind="vendor" />} />
                <Route path="vendors/:id/edit" element={<ContactFormPage kind="vendor" />} />
                <Route path="sending-log" element={<SendingLogPage />} />
                <Route path="settings/reminders" element={<ReminderRulesPage />} />
                <Route path="settings/templates" element={<MessageTemplatesPage />} />
                <Route path="import-export" element={<ImportExportPage />} />
                <Route path="banking" element={<BankingPage />} />
                <Route path="banking/new" element={<BankAccountFormPage />} />
                <Route path="banking/:id" element={<BankAccountPage />} />
                <Route path="banking/:id/edit" element={<BankAccountFormPage />} />
                <Route path="banking/:id/import" element={<StatementImportPage />} />
                <Route path="banking/:id/reconcile" element={<ReconcileAccountPage />} />
                <Route path="bank-reconciliations/:id" element={<ReconciliationPage />} />
                <Route path="bank-rules" element={<BankRulesPage />} />
                <Route path="bank-transfers" element={<TransfersPage />} />
                <Route path="loans" element={<LoansPage />} />
                <Route path="loans/new" element={<LoanFormPage />} />
                <Route path="loans/:id" element={<LoanDetailPage />} />
                <Route path="banking-settings" element={<BankingSettingsPage />} />
                <Route path="accounts" element={<AccountsPage />} />
                <Route path="journals" element={<JournalsPage />} />
                <Route path="journals/new" element={<JournalFormPage />} />
                <Route path="journals/:id" element={<JournalDetailPage />} />
                <Route path="journals/:id/edit" element={<JournalFormPage />} />
                <Route path="templates" element={<TemplatesPage />} />
                <Route path="recurring" element={<RecurringPage />} />
                <Route path="recurring/new" element={<RecurringFormPage />} />
                <Route path="recurring/:id" element={<RecurringDetailPage />} />
                <Route path="periods" element={<PeriodsPage />} />
                <Route path="exceptions" element={<ExceptionsPage />} />
                <Route path="automation" element={<AutomationPage />} />
                <Route path="close" element={<CloseMonthsPage />} />
                <Route path="close/tie-outs" element={<TieOutsPage />} />
                <Route path="close/:periodId" element={<ClosePeriodPage />} />
                <Route path="fx/rates" element={<ExchangeRatesPage />} />
                <Route path="fx/revaluations" element={<RevaluationsPage />} />
                <Route path="opening-balances" element={<OpeningListPage />} />
                <Route path="opening-balances/:id" element={<OpeningDetailPage />} />
                <Route path="tally" element={<TallyPage />} />
                <Route path="tally/:id" element={<TallyImportPage />} />
                <Route path="audit" element={<AuditPage />} />
                <Route path="reports" element={<ReportsHomePage />} />
                <Route path="reports/view/:code" element={<ReportViewerPage />} />
                <Route path="reports/schedules" element={<SchedulesPage />} />
                <Route path="reports/trial-balance" element={<TrialBalancePage />} />
                <Route path="reports/general-ledger" element={<GeneralLedgerPage />} />
                <Route path="tax/calculator" element={<TaxCalculatorPage />} />
                <Route path="tax/gst" element={<GstRegistrationsPage />} />
                <Route path="tax/rates" element={<TaxRatesPage />} />
                <Route path="tax/tds" element={<TdsRegisterPage />} />
                <Route path="tax/tds/thresholds" element={<TdsThresholdsPage />} />
                <Route path="tax/tds/certificates" element={<TdsCertificatesPage />} />
                <Route path="tax/tds/settings" element={<TdsSettingsPage />} />
                <Route path="tax/tds/challans" element={<TdsChallansPage />} />
                <Route path="tax/tds/26q" element={<Form26qPage />} />
                <Route path="tax/tds/26as" element={<Form26asPage />} />
                <Route path="tax/tcs" element={<TcsRegisterPage />} />
                <Route path="gst" element={<FilingCalendarPage />} />
                <Route path="gst/gstr1" element={<Gstr1Page />} />
                <Route path="gst/gstr3b" element={<Gstr3bPage />} />
                <Route path="gst/gstr2b" element={<Gstr2bPage />} />
                <Route path="gst/itc" element={<ItcRegisterPage />} />
                <Route path="gst/rcm" element={<RcmPage />} />
                <Route path="gst/einvoices" element={<EInvoicesPage />} />
                <Route path="gst/eway-bills" element={<EwayBillsPage />} />
              </Routes>
            </div>
          </main>
        </div>
      </div>
    </EntityContext.Provider>
  );
}

/** Books / Sales / Invoices — where you are (as the Warehouse pages); earlier steps link back. */
function Breadcrumb({ pathname }: { pathname: string }): JSX.Element {
  const crumbs = crumbsFor(pathname);
  return (
    <nav className="books-crumbs" aria-label="Breadcrumb">
      {crumbs.map((c, i) => (
        <span key={`${c.label}-${i}`}>
          {i > 0 && <span className="sep"> / </span>}
          {c.to && i < crumbs.length - 1 ? (
            <Link to={c.to}>{c.label}</Link>
          ) : (
            <span className={i === crumbs.length - 1 ? 'here' : undefined}>{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
