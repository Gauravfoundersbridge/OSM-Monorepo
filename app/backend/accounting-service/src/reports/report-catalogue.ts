/**
 * The report catalogue (Spec 3 §16): what the Reports home lists. Runnable reports go
 * through the shared viewer (`books/reports/run/:code`); the others are screens built in
 * earlier phases that already answer that report (GSTR-1, tie-outs…) and are listed here
 * so everything is found in one place, with the names Zoho Books uses.
 */

export type ReportGroup =
  'business_overview' | 'receivables' | 'payables' | 'accountant' | 'gst' | 'tds';

export const REPORT_GROUPS: Record<ReportGroup, string> = {
  business_overview: 'Business Overview',
  receivables: 'Receivables',
  payables: 'Payables',
  accountant: 'Accountant',
  gst: 'GST',
  tds: 'TDS and TCS',
};

export interface ReportOptions {
  /** 'period' reports cover dates; 'as_of' reports are on one date. */
  dates: 'period' | 'as_of';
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
    options: { dates: 'period', compare: true, columns: true, format: true, gstin: true },
    explain: [
      'Income = credits minus debits on income accounts in the period; expenses = debits minus credits on expense accounts.',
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
    code: 'fx_gain_loss',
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

export function reportDefinition(code: string): ReportCatalogueEntry | undefined {
  return REPORT_CATALOGUE.find((r) => r.code === code);
}
