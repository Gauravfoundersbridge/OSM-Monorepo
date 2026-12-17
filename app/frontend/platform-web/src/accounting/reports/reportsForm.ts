import { CatalogueEntry, Drill, ReportColumn } from './reportsApi';

/** Report viewer helpers (B8a): choices, the URL they live in, and where a number leads. */

export const PRESETS = [
  ['today', 'Today'],
  ['this_week', 'This week'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['this_quarter', 'This quarter'],
  ['last_quarter', 'Last quarter'],
  ['this_fy', 'This financial year'],
  ['last_fy', 'Last financial year'],
  ['custom', 'Custom dates'],
] as const;

/** As-of reports: "Today", "End of last month"… read as the date to look at. */
export const AS_OF_PRESETS = [
  ['today', 'Today'],
  ['last_month', 'End of last month'],
  ['last_quarter', 'End of last quarter'],
  ['last_fy', 'End of last financial year'],
  ['custom', 'Choose a date'],
] as const;

export const COMPARISONS = [
  ['none', 'No comparison'],
  ['previous_period', 'Previous period'],
  ['previous_year', 'Same period last year'],
] as const;

export const SPLITS = [
  ['total', 'One column'],
  ['month', 'By month'],
  ['quarter', 'By quarter'],
] as const;

export const FORMATS = [
  ['standard', 'Standard'],
  ['schedule3', 'Schedule III'],
] as const;

export const BASES = [
  ['due_date', 'By due date'],
  ['invoice_date', 'By invoice date'],
] as const;

export const FILE_FORMATS = [
  ['xlsx', 'Excel'],
  ['pdf', 'PDF'],
  ['csv', 'CSV'],
] as const;

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** The choices a report starts with when the URL has none. */
export function defaultParams(entry: CatalogueEntry): Record<string, string> {
  if (entry.options?.dates === 'today') return {};
  if (entry.options?.dates === 'as_of') return { preset: 'today' };
  return { preset: 'this_month' };
}

/** Choices the report understands, from the URL (unknown keys dropped, defaults filled). */
export function paramsFrom(search: URLSearchParams, entry: CatalogueEntry): Record<string, string> {
  const keep = [
    'preset',
    'from',
    'to',
    'compare',
    'columns',
    'format',
    'showZero',
    'basis',
    'partyId',
    'gstRegistrationId',
    'accountId',
    'accounting',
  ];
  const out: Record<string, string> = {};
  for (const key of keep) {
    const value = search.get(key);
    if (value) out[key] = value;
  }
  if (entry.options?.dates === 'today') {
    delete out.preset;
    delete out.from;
    delete out.to;
    return out;
  }
  if (!out.preset && !(out.from && out.to)) Object.assign(out, defaultParams(entry));
  if (out.from && out.to && !out.preset) out.preset = 'custom';
  if (out.preset !== 'custom') {
    delete out.from;
    delete out.to;
  }
  return out;
}

/** A change of choices: compare and split cannot both be on; a preset clears custom dates. */
export function changeParams(
  current: Record<string, string>,
  patch: Record<string, string>,
): Record<string, string> {
  const next = { ...current, ...patch };
  if (patch.compare && patch.compare !== 'none') next.columns = 'total';
  if (patch.columns && patch.columns !== 'total') next.compare = 'none';
  if (patch.preset && patch.preset !== 'custom') {
    delete next.from;
    delete next.to;
  }
  for (const [k, v] of Object.entries(next)) if (v === '' || v === undefined) delete next[k];
  if (next.compare === 'none') delete next.compare;
  if (next.columns === 'total') delete next.columns;
  if (next.format === 'standard') delete next.format;
  if (next.showZero === 'false') delete next.showZero;
  if (next.accounting === 'accrual') delete next.accounting;
  return next;
}

export const DOCUMENT_PATHS: Record<string, string> = {
  journal: '/accounting/journals',
  estimate: '/accounting/estimates',
  sales_order: '/accounting/sales-orders',
  challan: '/accounting/delivery-challans',
  recurring_invoice: '/accounting/recurring-invoices',
  expense: '/accounting/expenses',
  payment_run: '/accounting/payment-runs',
  purchase_order: '/accounting/purchase-orders',
  purchase_receive: '/accounting/purchase-receives',
  bank_transaction: '/accounting/banking',
  invoice: '/accounting/invoices',
  bill: '/accounting/bills',
  credit_note: '/accounting/credit-notes',
  vendor_credit: '/accounting/vendor-credits',
  payment: '/accounting/payments-received',
  payment_made: '/accounting/payments-made',
};

/**
 * Where clicking a number goes: the account's general ledger for that column's dates, the
 * document itself, or another report with these choices (ageing details for a customer).
 */
export function drillPath(
  drill: Drill | undefined,
  column: ReportColumn | undefined,
  params: Record<string, string>,
): string | null {
  if (!drill) return null;
  if (drill.kind === 'ledger') {
    if (!column?.from || !column.to) return null;
    const q = new URLSearchParams({ accountId: drill.accountId, from: column.from, to: column.to });
    return `/accounting/reports/general-ledger?${q}`;
  }
  if (drill.kind === 'document') {
    const base = DOCUMENT_PATHS[drill.documentKind];
    return base ? `${base}/${drill.id}` : null;
  }
  const next: Record<string, string> = { ...drill.params };
  // Ageing details keep the date and basis; other drills bring their own dates.
  if (!drill.params.from && params.preset) {
    next.preset = params.preset;
    if (params.from) next.from = params.from;
    if (params.to) next.to = params.to;
  } else if (drill.params.from) next.preset = 'custom';
  if (params.basis && !next.basis) next.basis = params.basis;
  return `/accounting/reports/view/${drill.code}?${new URLSearchParams(next)}`;
}

export function cellText(
  column: ReportColumn,
  value: string | number | null | undefined,
  formatInr: (paise: number) => string,
  formatDate: (d: string) => string,
): string {
  if (value === null || value === undefined || value === '')
    return column.kind === 'percent' ? '—' : '';
  if (column.kind === 'money' && typeof value === 'number') return formatInr(value);
  if (column.kind === 'percent' && typeof value === 'number')
    return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
  if (column.kind === 'date' && typeof value === 'string') return formatDate(value);
  return String(value);
}

/** Next scheduled day in words: "Every Monday", "On the 1st of each month". */
export function scheduleWhen(s: {
  frequency: 'weekly' | 'monthly';
  dayOfWeek: number | null;
  dayOfMonth: number | null;
}): string {
  if (s.frequency === 'weekly') return `Every ${WEEKDAYS[(s.dayOfWeek ?? 1) - 1]}`;
  const d = s.dayOfMonth ?? 1;
  const suffix =
    d % 10 === 1 && d !== 11
      ? 'st'
      : d % 10 === 2 && d !== 12
        ? 'nd'
        : d % 10 === 3 && d !== 13
          ? 'rd'
          : 'th';
  return `On the ${d}${suffix} of each month`;
}

/** Words for a saved set of choices: "Last month · compared with the previous period · Schedule III". */
export function paramsSummary(params: Record<string, string>): string {
  const label = <T extends readonly (readonly [string, string])[]>(list: T, value?: string) =>
    list.find(([k]) => k === value)?.[1];
  const parts = [
    params.preset === 'custom' && params.from
      ? `${params.from} to ${params.to}`
      : label(PRESETS, params.preset),
    params.compare && params.compare !== 'none'
      ? `compared with ${label(COMPARISONS, params.compare)?.toLowerCase()}`
      : null,
    params.columns && params.columns !== 'total'
      ? label(SPLITS, params.columns)?.toLowerCase()
      : null,
    params.format === 'schedule3' ? 'Schedule III' : null,
    params.basis ? label(BASES, params.basis)?.toLowerCase() : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

/** Where a catalogue entry opens: the viewer, or the screen an earlier phase built. */
export function reportPath(entry: CatalogueEntry): string {
  return entry.path ?? `/accounting/reports/view/${entry.code}`;
}

/** Reports laid out by account, where accounts with no amount may be shown. */
export const SHOWS_ZERO = new Set([
  'profit_and_loss',
  'balance_sheet',
  'cash_flow',
  'pl_by_channel',
  'movement_of_equity',
  'bank_book',
  'cash_book',
]);

export const ACCOUNTING_BASES = [
  ['accrual', 'Accrual'],
  ['cash', 'Cash'],
] as const;
