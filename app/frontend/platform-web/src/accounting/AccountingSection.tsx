import { useMemo, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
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
import { GstRegistrationsPage } from './tax/pages/GstRegistrationsPage';
import { TaxCalculatorPage } from './tax/pages/TaxCalculatorPage';
import { TaxRatesPage } from './tax/pages/TaxRatesPage';
import { TdsCertificatesPage } from './tax/pages/TdsCertificatesPage';
import { TdsRegisterPage } from './tax/pages/TdsRegisterPage';
import { TdsSettingsPage } from './tax/pages/TdsSettingsPage';
import { TdsThresholdsPage } from './tax/pages/TdsThresholdsPage';
import './accounting.css';

const MENU: Array<{ heading: string; links: Array<{ to: string; label: string; end?: boolean }> }> =
  [
    {
      heading: '',
      links: [
        { to: '/accounting', label: 'Overview', end: true },
        { to: '/accounting/items', label: 'Items' },
      ],
    },
    {
      heading: 'Sales',
      links: [
        { to: '/accounting/customers', label: 'Customers' },
        { to: '/accounting/estimates', label: 'Estimates' },
        { to: '/accounting/sales-orders', label: 'Sales Orders' },
        { to: '/accounting/delivery-challans', label: 'Delivery Challans' },
        { to: '/accounting/invoices', label: 'Invoices' },
        { to: '/accounting/recurring-invoices', label: 'Recurring Invoices' },
        { to: '/accounting/payments-received', label: 'Payments Received' },
        { to: '/accounting/credit-notes', label: 'Credit Notes' },
      ],
    },
    {
      heading: 'Purchases',
      links: [
        { to: '/accounting/vendors', label: 'Vendors' },
        { to: '/accounting/expenses', label: 'Expenses' },
        { to: '/accounting/purchase-orders', label: 'Purchase Orders' },
        { to: '/accounting/purchase-receives', label: 'Goods Received' },
        { to: '/accounting/bills', label: 'Bills' },
        { to: '/accounting/payments-made', label: 'Payments Made' },
        { to: '/accounting/vendor-credits', label: 'Vendor Credits' },
        { to: '/accounting/payment-runs', label: 'Payment Runs' },
        { to: '/accounting/purchase-settings', label: 'Purchase Settings' },
      ],
    },
    {
      heading: 'Banking',
      links: [
        { to: '/accounting/banking', label: 'Banking' },
        { to: '/accounting/bank-rules', label: 'Bank Rules' },
        { to: '/accounting/bank-transfers', label: 'Transfers' },
        { to: '/accounting/loans', label: 'Loans and EMIs' },
        { to: '/accounting/banking-settings', label: 'Banking Settings' },
      ],
    },
    {
      heading: 'Documents and messages',
      links: [
        { to: '/accounting/sending-log', label: 'Sending Log' },
        { to: '/accounting/settings/reminders', label: 'Payment Reminders' },
        { to: '/accounting/settings/templates', label: 'Message Templates' },
        { to: '/accounting/import-export', label: 'Import and Export' },
      ],
    },
    {
      heading: 'Accountant',
      links: [
        { to: '/accounting/journals', label: 'Manual Journals' },
        { to: '/accounting/recurring', label: 'Recurring Journals' },
        { to: '/accounting/templates', label: 'Journal Templates' },
        { to: '/accounting/accounts', label: 'Chart of Accounts' },
        { to: '/accounting/periods', label: 'Periods and Locks' },
        { to: '/accounting/exceptions', label: 'Posting Exceptions' },
      ],
    },
    {
      heading: 'Tax',
      links: [
        { to: '/accounting/tax/calculator', label: 'Tax Calculator' },
        { to: '/accounting/tax/tds', label: 'TDS Register', end: true },
        { to: '/accounting/tax/tds/thresholds', label: 'TDS Limits by Vendor' },
        { to: '/accounting/tax/tds/certificates', label: 'TDS Certificates' },
      ],
    },
    {
      heading: 'Tax settings',
      links: [
        { to: '/accounting/tax/gst', label: 'GST Registrations' },
        { to: '/accounting/tax/rates', label: 'Taxes' },
        { to: '/accounting/tax/tds/settings', label: 'TDS Settings' },
      ],
    },
    {
      heading: 'Reports',
      links: [
        { to: '/accounting/reports/trial-balance', label: 'Trial Balance' },
        { to: '/accounting/reports/general-ledger', label: 'General Ledger' },
      ],
    },
  ];

/** Routes under /accounting (Books, Spec 3). */
export function AccountingSection(): JSX.Element {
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
      <main className="accounting">
        <Loading what="books" />
      </main>
    );
  if (entities.errors.length)
    return (
      <main className="accounting">
        <h1>Accounting</h1>
        <ErrorList errors={entities.errors} />
      </main>
    );
  if (!state)
    return (
      <main className="accounting">
        <SetupPage onCreated={onCreated} first />
      </main>
    );

  return (
    <EntityContext.Provider value={state}>
      <div className="accounting layout">
        <aside className="sidebar">
          <label className="entity-switch">
            Company
            <select value={state.entity.id} onChange={(e) => state.select(e.target.value)}>
              {state.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <NavLink className="add-company" to="/accounting/setup">
            + Add company
          </NavLink>
          {MENU.map((section) => (
            <nav key={section.heading || 'top'} aria-label={section.heading || 'Accounting'}>
              {section.heading && <h3>{section.heading}</h3>}
              {section.links.map((link) => (
                <NavLink key={link.to} to={link.to} end={link.end}>
                  {link.label}
                </NavLink>
              ))}
            </nav>
          ))}
        </aside>
        <main className="content" key={state.entity.id}>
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
            <Route path="estimates" element={<SalesDocsPage key="estimate" kind="estimate" />} />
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
            <Route path="reports/trial-balance" element={<TrialBalancePage />} />
            <Route path="reports/general-ledger" element={<GeneralLedgerPage />} />
            <Route path="tax/calculator" element={<TaxCalculatorPage />} />
            <Route path="tax/gst" element={<GstRegistrationsPage />} />
            <Route path="tax/rates" element={<TaxRatesPage />} />
            <Route path="tax/tds" element={<TdsRegisterPage />} />
            <Route path="tax/tds/thresholds" element={<TdsThresholdsPage />} />
            <Route path="tax/tds/certificates" element={<TdsCertificatesPage />} />
            <Route path="tax/tds/settings" element={<TdsSettingsPage />} />
          </Routes>
        </main>
      </div>
    </EntityContext.Provider>
  );
}
