/**
 * Auditor access and the auditor pack, pure parts (Spec 3 §2 "Auditor: read-only for the
 * year under audit; audit trail and exports", §16 "Auditor pack").
 */

/** What goes into the pack, in order: file name, report, choices (dates added per year). */
export interface PackItem {
  file: string;
  report: string;
  /** 'year': the fiscal year; 'end': as of its last day. */
  dates: 'year' | 'end';
  params?: Record<string, string>;
}

export const PACK_ITEMS: PackItem[] = [
  { file: '01 Trial Balance', report: 'trial_balance', dates: 'year' },
  {
    file: '02 Profit and Loss (Schedule III)',
    report: 'profit_and_loss',
    dates: 'year',
    params: { format: 'schedule3' },
  },
  {
    file: '03 Balance Sheet (Schedule III)',
    report: 'balance_sheet',
    dates: 'end',
    params: { format: 'schedule3' },
  },
  { file: '04 Cash Flow Statement', report: 'cash_flow', dates: 'year' },
  { file: '05 Movement of Equity', report: 'movement_of_equity', dates: 'year' },
  { file: '06 Trial Balance by Month', report: 'trial_balance_by_period', dates: 'year' },
  { file: '07 General Ledger (all accounts)', report: 'account_transactions', dates: 'year' },
  { file: '08 Journal Report', report: 'journal_report', dates: 'year' },
  { file: '09 Invoice Register', report: 'invoice_register', dates: 'year' },
  { file: '10 Credit Note Register', report: 'credit_note_register', dates: 'year' },
  { file: '11 Payments Received', report: 'payments_received_register', dates: 'year' },
  { file: '12 Bill Register', report: 'bill_register', dates: 'year' },
  { file: '13 Vendor Credit Register', report: 'vendor_credit_register', dates: 'year' },
  { file: '14 Payments Made', report: 'payments_made_register', dates: 'year' },
  { file: '15 Expense Details', report: 'expense_details', dates: 'year' },
  { file: '16 AR Ageing at Year End', report: 'ar_ageing_details', dates: 'end' },
  { file: '17 AP Ageing at Year End', report: 'ap_ageing_details', dates: 'end' },
  { file: '18 Goods Received Not Billed at Year End', report: 'grn_not_billed', dates: 'end' },
  {
    file: '19 Bank Reconciliation at Year End',
    report: 'bank_reconciliation_statement',
    dates: 'end',
  },
  { file: '20 Bank Book', report: 'bank_book', dates: 'year' },
  { file: '21 GST Liability by Month', report: 'gst_liability', dates: 'year' },
  { file: '22 HSN Summary (Sales)', report: 'hsn_summary_sales', dates: 'year' },
  { file: '23 HSN Summary (Purchases)', report: 'hsn_summary_purchases', dates: 'year' },
  { file: '24 GSTR-9 Data Pack', report: 'gstr9_pack', dates: 'year' },
  { file: '25 TDS Deduction Register', report: 'tds_deduction_register', dates: 'year' },
  { file: '26 Audit Trail', report: 'audit_trail', dates: 'year' },
];

/** Most lines a list in the pack carries (the screen shows 5,000). */
export const PACK_LIMIT = 500_000;

export interface Window {
  from: string;
  to: string;
}

/**
 * What an auditor may call: read-only, and only these. Everything else (creating,
 * changing, posting, other screens' data) is refused.
 */
const AUDITOR_ROUTES: Array<{ path: RegExp; dates?: 'query' }> = [
  { path: /^\/books\/entities(\/[0-9a-f-]{36})?$/ },
  { path: /^\/books\/accounts$/ },
  { path: /^\/books\/ledger\/account-types$/ },
  { path: /^\/books\/gst\/registrations$/ },
  { path: /^\/books\/reports\/catalogue$/ },
  { path: /^\/books\/reports\/run\/[a-z0-9_]+(\/export)?$/ },
  { path: /^\/books\/reports\/(trial-balance|general-ledger)$/, dates: 'query' },
  { path: /^\/books\/journals\/[0-9a-f-]{36}$/ },
  { path: /^\/books\/audit\/me$/ },
  { path: /^\/books\/audit\/packs$/ },
  { path: /^\/books\/audit\/packs\/[0-9a-f-]{36}(\/file)?$/ },
];

export type AuditorDecision =
  { allow: true; checkDates?: boolean } | { allow: false; reason: string };

export function auditorMayCall(method: string, path: string): AuditorDecision {
  if (method !== 'GET')
    return {
      allow: false,
      reason: 'audit.read_only: Auditors can only read; nothing can be changed',
    };
  const clean = path.replace(/\/+$/, '').split('?')[0];
  const route = AUDITOR_ROUTES.find((r) => r.path.test(clean));
  if (!route)
    return {
      allow: false,
      reason:
        'audit.read_only: Auditors can open reports, the ledger, entries and the auditor pack only',
    };
  return { allow: true, checkDates: route.dates === 'query' };
}

export function datesInWindow(
  from: string | undefined,
  to: string | undefined,
  window: Window,
): boolean {
  return !!from && !!to && from >= window.from && to <= window.to && from <= to;
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Problems with a new engagement (an auditor, a company, a fiscal year). */
export function engagementProblems(input: { auditorName: string; email: string }): string[] {
  const problems: string[] = [];
  if (!input.auditorName.trim()) problems.push('Enter the auditor’s name');
  if (!EMAIL.test(input.email.trim()))
    problems.push('Enter the auditor’s email address (it is how they sign in)');
  return problems;
}
