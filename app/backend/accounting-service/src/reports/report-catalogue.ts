/**
 * The report catalogue (Spec 3 §16): what the Reports home lists. Runnable reports go
 * through the shared viewer (`books/reports/run/:code`); the others are screens built in
 * earlier phases that already answer that report (GSTR-1, tie-outs…) and are listed here
 * so everything is found in one place, with the names Zoho Books uses.
 */

export type ReportGroup =
  | 'business_overview'
  | 'sales'
  | 'receivables'
  | 'payables'
  | 'banking'
  | 'accountant'
  | 'gst'
  | 'tds'
  | 'inventory';

export const REPORT_GROUPS: Record<ReportGroup, string> = {
  business_overview: 'Business Overview',
  sales: 'Sales',
  receivables: 'Receivables',
  payables: 'Purchases and Payables',
  banking: 'Banking',
  accountant: 'Accountant',
  gst: 'GST',
  tds: 'TDS and TCS',
  inventory: 'Inventory (values from WMS)',
};

export interface ReportOptions {
  /** 'period' reports cover dates; 'as_of' reports are on one date; 'today' ones have no date. */
  dates: 'period' | 'as_of' | 'today';
  /** An account picker: bank accounts, cash accounts or any account. */
  account?: 'bank' | 'cash' | 'any';
  /** Accrual or cash basis (P&L). */
  cashBasis?: boolean;
  compare?: boolean;
  columns?: boolean;
  format?: boolean;
  basis?: boolean;
  gstin?: boolean;
}

export interface ReportCatalogueEntry {
  code: string;
  group: ReportGroup;
  name: string;
  description: string;
  /** Opens in the report viewer. */
  runnable: boolean;
  /** For reports that are their own screen. */
  path?: string;
  options?: ReportOptions;
  /** Explain: how the numbers are made, in plain words. */
  explain: string[];
}

const POSTED =
  'From posted journal entries only (drafts are left out), in rupees; a reversed entry and its reversal both count, so they cancel.';

export const REPORT_CATALOGUE: ReportCatalogueEntry[] = [
  {
    code: 'profit_and_loss',
    group: 'business_overview',
    name: 'Profit and Loss',
    description: 'Income, costs and the profit or loss for a period.',
    runnable: true,
    options: {
      dates: 'period',
      compare: true,
      columns: true,
      format: true,
      gstin: true,
      cashBasis: true,
    },
    explain: [
      'Income = credits minus debits on income accounts in the period; expenses = debits minus credits on expense accounts.',
      'Cash basis: an invoice’s income counts when it is paid, in proportion to the amount paid; a bill’s cost when you pay it.',
      'Gross profit = operating income − cost of goods sold. Operating profit = gross profit − operating expense. Net profit adds non operating income and takes off non operating expense.',
      'Schedule III format groups the same accounts by the line each account is mapped to in the chart of accounts (Companies Act, Division I).',
      POSTED,
    ],
  },
  {
    code: 'balance_sheet',
    group: 'business_overview',
    name: 'Balance Sheet',
    description: 'What the company owns and owes on a date.',
    runnable: true,
    options: { dates: 'as_of', compare: true, columns: true, format: true },
    explain: [
      'Balances of asset, liability and equity accounts on the date, from the first entry ever.',
      'Profit of earlier fiscal years is shown in retained earnings and this year’s profit (to the date) as current year earnings, as Zoho and Tally show it without a closing entry.',
      'Assets always equal liabilities plus equity because every entry is balanced.',
      POSTED,
    ],
  },
  {
    code: 'cash_flow',
    group: 'business_overview',
    name: 'Cash Flow Statement',
    description: 'Where cash came from and went to (indirect method).',
    runnable: true,
    options: { dates: 'period', compare: true },
    explain: [
      'Starts from net profit, adds back depreciation and adjusts for changes in receivables, stock, payables and other current items (operating); then fixed assets (investing); then loans and capital (financing).',
      'Each balance sheet account’s change lands on exactly one line, so the net change always equals the change in cash and bank accounts.',
      'Opening-balance entries are treated as where the books start, not as cash that moved.',
      POSTED,
    ],
  },
  {
    code: 'trial_balance',
    group: 'accountant',
    name: 'Trial Balance',
    description: 'Every account’s opening, movement and closing balance.',
    runnable: true,
    path: '/accounting/reports/trial-balance',
    options: { dates: 'period' },
    explain: [
      'Income and expense accounts start each fiscal year at zero; earlier years’ profit is in the opening balance of retained earnings.',
      POSTED,
    ],
  },
  {
    code: 'general_ledger',
    group: 'accountant',
    name: 'General Ledger',
    description: 'Every entry on one account, with a running balance.',
    runnable: false,
    path: '/accounting/reports/general-ledger',
    explain: [POSTED],
  },
  {
    code: 'ar_ageing_summary',
    group: 'receivables',
    name: 'AR Ageing Summary',
    description: 'How much each customer owes, by how overdue it is.',
    runnable: true,
    options: { dates: 'as_of', basis: true },
    explain: [
      'Open amounts on accounts receivable on the date, one per invoice (payments and credit notes already taken off).',
      'By due date: days past the due date ("Not yet due" before it). By invoice date: days since the invoice.',
      'The total equals the accounts receivable balance; customer advances are not in it (they are a liability).',
      POSTED,
    ],
  },
  {
    code: 'ar_ageing_details',
    group: 'receivables',
    name: 'AR Ageing Details',
    description: 'Each unpaid invoice with its age.',
    runnable: true,
    options: { dates: 'as_of', basis: true },
    explain: [
      'One line per invoice still open on the date, with its balance, due date and days overdue.',
      'Amounts on account with no invoice (for example an opening balance typed without a bill number) show as "On account".',
      POSTED,
    ],
  },
  {
    code: 'ap_ageing_summary',
    group: 'payables',
    name: 'AP Ageing Summary',
    description: 'How much you owe each vendor, by how overdue it is.',
    runnable: true,
    options: { dates: 'as_of', basis: true },
    explain: [
      'Open amounts on accounts payable on the date, one per bill (payments and vendor credits already taken off).',
      'The total equals the accounts payable balance; vendor advances are not in it (they are an asset).',
      POSTED,
    ],
  },
  {
    code: 'ap_ageing_details',
    group: 'payables',
    name: 'AP Ageing Details',
    description: 'Each unpaid bill with its age.',
    runnable: true,
    options: { dates: 'as_of', basis: true },
    explain: [
      'One line per bill still open on the date, with its balance, due date and days overdue.',
      POSTED,
    ],
  },
  {
    code: 'control_tie_outs',
    group: 'accountant',
    name: 'Control Account Tie-outs',
    description: 'Marketplace, gateway, courier and GRN balances by open item.',
    runnable: false,
    path: '/accounting/close/tie-outs',
    explain: [],
  },
  {
    code: 'period_close_status',
    group: 'accountant',
    name: 'Period Close Status',
    description: 'Each month’s close checklist and lock.',
    runnable: false,
    path: '/accounting/close',
    explain: [],
  },
  {
    code: 'posting_exceptions',
    group: 'accountant',
    name: 'Posting Exceptions Log',
    description: 'Events from other modules that could not post.',
    runnable: false,
    path: '/accounting/exceptions',
    explain: [],
  },
  {
    code: 'fx_revaluations',
    group: 'accountant',
    name: 'Currency Adjustments',
    description: 'Month-end revaluation of foreign invoices and bills.',
    runnable: false,
    path: '/accounting/fx/revaluations',
    explain: [],
  },
  {
    code: 'opening_balances',
    group: 'accountant',
    name: 'Opening Balance Report',
    description: 'The balances the books started with.',
    runnable: false,
    path: '/accounting/opening-balances',
    explain: [],
  },
  {
    code: 'gstr1',
    group: 'gst',
    name: 'GSTR-1 Summary',
    description: 'Outward supplies by section for a month.',
    runnable: false,
    path: '/accounting/gst/gstr1',
    explain: [],
  },
  {
    code: 'gstr3b',
    group: 'gst',
    name: 'GSTR-3B Summary',
    description: 'Tax payable, credit used and cash to pay.',
    runnable: false,
    path: '/accounting/gst/gstr3b',
    explain: [],
  },
  {
    code: 'gstr2b',
    group: 'gst',
    name: 'GSTR-2B Reconciliation',
    description: 'Vendor-reported bills matched with Books.',
    runnable: false,
    path: '/accounting/gst/gstr2b',
    explain: [],
  },
  {
    code: 'itc_register',
    group: 'gst',
    name: 'ITC Register',
    description: 'Input tax credit claimed, waiting and reversed.',
    runnable: false,
    path: '/accounting/gst/itc',
    explain: [],
  },
  {
    code: 'reverse_charge',
    group: 'gst',
    name: 'Reverse Charge Register',
    description: 'Purchases where you pay the GST.',
    runnable: false,
    path: '/accounting/gst/rcm',
    explain: [],
  },
  {
    code: 'einvoices',
    group: 'gst',
    name: 'E-Invoice Register',
    description: 'IRNs generated, failed and cancelled.',
    runnable: false,
    path: '/accounting/gst/einvoices',
    explain: [],
  },
  {
    code: 'eway_bills',
    group: 'gst',
    name: 'E-Way Bill Register',
    description: 'E-way bills with validity.',
    runnable: false,
    path: '/accounting/gst/eway-bills',
    explain: [],
  },
  {
    code: 'tds_challans',
    group: 'tds',
    name: 'TDS Payable and Challan Status',
    description: 'Challans paid and the deductions they cover.',
    runnable: false,
    path: '/accounting/tax/tds/challans',
    explain: [],
  },
  {
    code: 'form_26q',
    group: 'tds',
    name: 'Form 26Q Data',
    description: 'Quarterly TDS return data.',
    runnable: false,
    path: '/accounting/tax/tds/26q',
    explain: [],
  },
  {
    code: 'form_26as',
    group: 'tds',
    name: 'TDS Receivable vs 26AS',
    description: 'Tax customers deducted, matched with 26AS.',
    runnable: false,
    path: '/accounting/tax/tds/26as',
    explain: [],
  },
  {
    code: 'tcs_register',
    group: 'tds',
    name: 'TCS Collected',
    description: 'TCS collected per month.',
    runnable: false,
    path: '/accounting/tax/tcs',
    explain: [],
  },
];

const E = (
  code: string,
  group: ReportGroup,
  name: string,
  description: string,
  options: ReportOptions,
  explain: string[] = [],
): ReportCatalogueEntry => ({
  code,
  group,
  name,
  description,
  runnable: true,
  options,
  explain: [...explain, POSTED_OR_DOCS],
});

const POSTED_OR_DOCS =
  'Documents count when approved (posted); drafts and voided ones are left out. Amounts in rupees.';

/** B8b: the rest of the Spec 3 §16 catalogue. */
const B8B: ReportCatalogueEntry[] = [
  E(
    'movement_of_equity',
    'business_overview',
    'Movement of Equity',
    'How share capital and reserves changed, with the period’s profit.',
    { dates: 'period' },
    [
      'Each equity account: its balance before the period, what was added and taken out in it, and the balance at the end. Profit goes to retained earnings and surplus.',
    ],
  ),
  E(
    'business_ratios',
    'business_overview',
    'Business Performance Ratios',
    'Margins, liquidity and how fast money moves.',
    { dates: 'period' },
    [
      'Profit ratios use the period’s P&L; the others use balances on its last day (or today, if earlier). Days use the number of days in the period.',
    ],
  ),
  E(
    'pl_by_channel',
    'business_overview',
    'Profit and Loss by Channel',
    'Website, marketplaces, B2B side by side.',
    { dates: 'period' },
    [
      'The P&L with one column per sales channel. Sales go to a channel by their sales account; costs and fees by the channel the posting event named.',
    ],
  ),
  E(
    'sales_by_customer',
    'sales',
    'Sales by Customer',
    'Invoiced, credited and net sales per customer.',
    { dates: 'period' },
  ),
  E('sales_by_item', 'sales', 'Sales by Item', 'Quantity and value sold per item.', {
    dates: 'period',
  }),
  E('sales_by_state', 'sales', 'Sales by State', 'Sales and GST by place of supply.', {
    dates: 'period',
  }),
  E('invoice_register', 'sales', 'Invoice Register', 'Every invoice with its GST and balance.', {
    dates: 'period',
  }),
  E('credit_note_register', 'sales', 'Credit Note Register', 'Every credit note with its GST.', {
    dates: 'period',
  }),
  E(
    'sales_order_status',
    'sales',
    'Estimates and Sales Orders',
    'Where each estimate and order stands.',
    { dates: 'period' },
  ),
  E('challan_register', 'sales', 'Delivery Challan Register', 'Goods sent with challans.', {
    dates: 'period',
  }),
  E(
    'recurring_invoice_details',
    'sales',
    'Recurring Invoice Details',
    'Every repeating invoice and its next date.',
    { dates: 'today' },
  ),
  E(
    'payments_received_register',
    'sales',
    'Payments Received',
    'Every customer payment and how it was used.',
    { dates: 'period' },
  ),
  E('refund_history', 'sales', 'Refund History', 'Money returned to customers.', {
    dates: 'period',
  }),
  E(
    'customer_balances',
    'receivables',
    'Customer Balances',
    'What each customer owes today, less their credits.',
    { dates: 'today' },
  ),
  E(
    'customer_balance_summary',
    'receivables',
    'Customer Balance Summary',
    'Opening, invoiced, received and closing per customer.',
    { dates: 'period' },
  ),
  E(
    'unapplied_credits',
    'receivables',
    'Unapplied Credits',
    'Credit notes and payments not yet set against invoices.',
    { dates: 'today' },
  ),
  E('collections_forecast', 'receivables', 'Collections Forecast', 'When open invoices fall due.', {
    dates: 'today',
  }),
  E('dunning_history', 'receivables', 'Payment Reminder History', 'Reminders sent to customers.', {
    dates: 'period',
  }),
  E(
    'purchases_by_vendor',
    'payables',
    'Purchases by Vendor',
    'Billed, credited and net purchases per vendor.',
    { dates: 'period' },
  ),
  E('purchases_by_item', 'payables', 'Purchases by Item', 'Quantity and value bought per item.', {
    dates: 'period',
  }),
  E('bill_register', 'payables', 'Bill Register', 'Every bill with its GST, TDS and balance.', {
    dates: 'period',
  }),
  E('vendor_credit_register', 'payables', 'Vendor Credit Register', 'Every vendor credit.', {
    dates: 'period',
  }),
  E('expense_details', 'payables', 'Expense Details', 'Expenses recorded directly (not bills).', {
    dates: 'period',
    account: 'any',
  }),
  E('expenses_by_category', 'payables', 'Expenses by Category', 'Total per expense account.', {
    dates: 'period',
  }),
  E(
    'vendor_balances',
    'payables',
    'Vendor Balances',
    'What you owe each vendor today, less credits and advances.',
    { dates: 'today' },
  ),
  E(
    'vendor_balance_summary',
    'payables',
    'Vendor Balance Summary',
    'Opening, billed, paid and closing per vendor.',
    { dates: 'period' },
  ),
  E('payments_made_register', 'payables', 'Payments Made', 'Every payment to vendors.', {
    dates: 'period',
  }),
  E('payment_run_register', 'payables', 'Payment Run Register', 'Batches of vendor payments.', {
    dates: 'period',
  }),
  E(
    'msme_outstanding',
    'payables',
    'MSME Outstanding',
    'Unpaid bills of micro and small vendors, against the 45-day limit.',
    { dates: 'today' },
  ),
  E(
    'purchase_order_status',
    'payables',
    'Purchase Order Status',
    'Ordered, received and billed per order.',
    { dates: 'period' },
  ),
  E(
    'grn_not_billed',
    'payables',
    'Goods Received Not Billed',
    'Goods in, vendor bill still to come (GRNI).',
    { dates: 'as_of' },
  ),
  E(
    'three_way_match_variances',
    'payables',
    'Three-way Match Variances',
    'Bills accepted with a price or quantity difference.',
    { dates: 'period' },
  ),
  E(
    'landed_cost_allocation',
    'payables',
    'Landed Cost Allocation',
    'Freight and duty added to goods received.',
    { dates: 'period' },
  ),
  E(
    'bank_book',
    'banking',
    'Bank Book',
    'Every receipt and payment of a bank account, with the running balance.',
    { dates: 'period', account: 'bank' },
    ['From the bank accounts in the ledger: opening balance, each entry and the closing balance.'],
  ),
  E(
    'cash_book',
    'banking',
    'Cash Book',
    'Every cash receipt and payment, with the running balance.',
    { dates: 'period', account: 'cash' },
  ),
  E(
    'bank_reconciliation_statement',
    'banking',
    'Bank Reconciliation Statement',
    'Books balance to bank balance on a date.',
    { dates: 'as_of', account: 'bank' },
    [
      'Balance as per Books, plus payments not yet out of the bank, less deposits not yet credited, gives the balance the bank should show. An entry counts as in the bank once it is matched to a statement line dated on or before the date.',
    ],
  ),
  E(
    'uncategorised_transactions',
    'banking',
    'Uncategorised Transactions',
    'Statement lines still to explain.',
    { dates: 'period', account: 'bank' },
  ),
  E(
    'matched_transactions_log',
    'banking',
    'Matched Transactions Log',
    'Who matched, categorised or excluded which statement line.',
    { dates: 'period', account: 'bank' },
  ),
  E('loan_schedule', 'banking', 'Loan Schedules', 'EMIs, interest and balances of every loan.', {
    dates: 'today',
  }),
  E('cheque_register', 'banking', 'Cheque Register', 'Cheques received and issued.', {
    dates: 'period',
  }),
  E(
    'account_transactions',
    'accountant',
    'Account Transactions',
    'Every ledger line, for one account or all.',
    { dates: 'period', account: 'any' },
  ),
  E('day_book', 'accountant', 'Day Book', 'Every entry of the chosen days, in order.', {
    dates: 'period',
  }),
  E(
    'journal_report',
    'accountant',
    'Journal Report',
    'Each entry with its debit and credit lines.',
    { dates: 'period' },
  ),
  E(
    'trial_balance_by_period',
    'accountant',
    'Trial Balance by Period',
    'Each account’s movement, month by month.',
    { dates: 'period' },
    [
      'Debits less credits on each account in each month (or quarter with the quarter choice). Every column adds up to zero.',
    ],
  ),
  E(
    'automatic_postings_by_rule',
    'accountant',
    'Automatic Postings by Rule',
    'Entries made from OMS, WMS and Recon events.',
    { dates: 'period' },
  ),
  E(
    'audit_trail',
    'accountant',
    'Audit Trail',
    'Who posted, reversed, voided, closed or reopened what.',
    { dates: 'period' },
  ),
  E(
    'fx_gain_loss',
    'accountant',
    'Foreign Exchange Gain and Loss',
    'Realised and revaluation gains and losses.',
    { dates: 'period' },
  ),
  E('hsn_summary_sales', 'gst', 'HSN Summary (Sales)', 'Outward supplies by HSN or SAC.', {
    dates: 'period',
  }),
  E('hsn_summary_purchases', 'gst', 'HSN Summary (Purchases)', 'Inward supplies by HSN or SAC.', {
    dates: 'period',
  }),
  E(
    'gst_liability',
    'gst',
    'GST Liability and Payment',
    'Output tax, credit and GST to pay, month by month.',
    { dates: 'period' },
    [
      'From the GST accounts in the ledger, without the GSTR-3B set-off entries: output GST and reverse-charge GST for the month, less input tax credit taken. The GSTR-3B column shows whether the month’s return was filed.',
    ],
  ),
  E(
    'marketplace_tcs',
    'gst',
    'TCS Credit (Marketplaces)',
    'GST TCS collected by each marketplace.',
    { dates: 'period' },
  ),
  E(
    'gstr9_pack',
    'gst',
    'GSTR-9 Data Pack',
    'The year’s figures for the annual return.',
    { dates: 'period' },
    [
      'Invoices by GSTR-1 table, credit notes, and the input tax credit Books took, for the year chosen (last financial year by default).',
    ],
  ),
  E(
    'tds_deduction_register',
    'tds',
    'TDS Deduction Register',
    'Every TDS deduction by section, with its challan.',
    { dates: 'period' },
  ),
  E(
    'inventory_valuation',
    'inventory',
    'Inventory Valuation Summary',
    'Stock value by warehouse on a date.',
    { dates: 'as_of' },
  ),
  E(
    'cogs_by_warehouse',
    'inventory',
    'Cost of Goods Sold by Warehouse',
    'Cost of what was shipped, by warehouse.',
    { dates: 'period' },
  ),
  E(
    'stock_adjustments',
    'inventory',
    'Stock Adjustments and Write-offs',
    'Shrinkage and damage written off.',
    { dates: 'period' },
  ),
];

/** Screens of earlier phases that are reports in Spec 3 §16 too. */
const B8B_SCREENS: ReportCatalogueEntry[] = [
  {
    code: 'platform_receivables',
    group: 'receivables',
    name: 'Platform Receivables',
    description: 'Marketplace, gateway and COD balances, order by order.',
    runnable: false,
    path: '/accounting/close/tie-outs',
    explain: [],
  },
  {
    code: 'lower_deduction_certificates',
    group: 'tds',
    name: 'Lower Deduction Certificates',
    description: 'Vendors’ certificates for lower or no TDS.',
    runnable: false,
    path: '/accounting/tax/tds/certificates',
    explain: [],
  },
  {
    code: 'valuation_tie_out',
    group: 'inventory',
    name: 'Valuation Tie-out',
    description: 'Books stock value against the warehouse.',
    runnable: false,
    path: '/accounting/close/tie-outs',
    explain: [],
  },
];

REPORT_CATALOGUE.push(...B8B, ...B8B_SCREENS);

export function reportDefinition(code: string): ReportCatalogueEntry | undefined {
  return REPORT_CATALOGUE.find((r) => r.code === code);
}
