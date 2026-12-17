/**
 * The Books sidebar (client design, as the Warehouse and Orders sidebars): Dashboard and Items,
 * then groups that open and close. Each link is a list screen; records open from those lists.
 */
export interface MenuLink {
  to: string;
  label: string;
  end?: boolean;
  /** Icon key for top-level entries (see BooksSidebar). */
  key?: string;
}
export interface MenuGroup {
  key: string;
  heading: string;
  links: MenuLink[];
}

export const TOP_LINKS: MenuLink[] = [
  { to: '/accounting', label: 'Dashboard', end: true, key: 'dashboard' },
  { to: '/accounting/items', label: 'Items', key: 'items' },
];

export const MENU: MenuGroup[] = [
  {
    key: 'sales',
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
    key: 'purchases',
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
    key: 'banking',
    heading: 'Banking',
    links: [
      { to: '/accounting/banking', label: 'Bank Accounts' },
      { to: '/accounting/bank-rules', label: 'Bank Rules' },
      { to: '/accounting/bank-transfers', label: 'Transfers' },
      { to: '/accounting/loans', label: 'Loans and EMIs' },
      { to: '/accounting/banking-settings', label: 'Banking Settings' },
    ],
  },
  {
    key: 'gst',
    heading: 'GST Filing',
    links: [
      { to: '/accounting/gst', label: 'Filing Calendar', end: true },
      { to: '/accounting/gst/gstr1', label: 'GSTR-1' },
      { to: '/accounting/gst/gstr3b', label: 'GSTR-3B' },
      { to: '/accounting/gst/gstr2b', label: 'GSTR-2B Matching' },
      { to: '/accounting/gst/itc', label: 'ITC Register' },
      { to: '/accounting/gst/rcm', label: 'Reverse Charge' },
      { to: '/accounting/gst/einvoices', label: 'E-Invoices' },
      { to: '/accounting/gst/eway-bills', label: 'E-Way Bills' },
    ],
  },
  {
    key: 'tax',
    heading: 'GST & TDS',
    links: [
      { to: '/accounting/tax/calculator', label: 'Tax Calculator' },
      { to: '/accounting/tax/tds', label: 'TDS Register', end: true },
      { to: '/accounting/tax/tds/challans', label: 'TDS Challans' },
      { to: '/accounting/tax/tds/26q', label: 'Form 26Q' },
      { to: '/accounting/tax/tds/26as', label: 'Form 26AS' },
      { to: '/accounting/tax/tcs', label: 'TCS Register' },
      { to: '/accounting/tax/tds/thresholds', label: 'TDS Limits by Vendor' },
      { to: '/accounting/tax/tds/certificates', label: 'TDS Certificates' },
      { to: '/accounting/tax/gst', label: 'GST Registrations' },
      { to: '/accounting/tax/rates', label: 'Taxes' },
      { to: '/accounting/tax/tds/settings', label: 'TDS Settings' },
    ],
  },
  {
    key: 'accountant',
    heading: 'Accountant',
    links: [
      { to: '/accounting/journals', label: 'Manual Journals' },
      { to: '/accounting/recurring', label: 'Recurring Journals' },
      { to: '/accounting/templates', label: 'Journal Templates' },
      { to: '/accounting/accounts', label: 'Chart of Accounts' },
      { to: '/accounting/periods', label: 'Periods and Locks' },
      { to: '/accounting/automation', label: 'Automatic Postings' },
      { to: '/accounting/exceptions', label: 'Posting Exceptions' },
      { to: '/accounting/opening-balances', label: 'Opening Balances' },
      { to: '/accounting/fx/rates', label: 'Exchange Rates' },
      { to: '/accounting/tally', label: 'Tally Import and Export' },
    ],
  },
  {
    key: 'close',
    heading: 'Month-End Close',
    links: [
      { to: '/accounting/close', label: 'Close Checklist', end: true },
      { to: '/accounting/close/tie-outs', label: 'Control Tie-outs' },
      { to: '/accounting/fx/revaluations', label: 'Currency Adjustments' },
      { to: '/accounting/audit', label: 'Audit' },
    ],
  },
  {
    key: 'documents',
    heading: 'Documents',
    links: [
      { to: '/accounting/sending-log', label: 'Sending Log' },
      { to: '/accounting/settings/reminders', label: 'Payment Reminders' },
      { to: '/accounting/settings/templates', label: 'Message Templates' },
      { to: '/accounting/import-export', label: 'Import and Export' },
    ],
  },
  {
    key: 'reports',
    heading: 'Reports',
    links: [
      { to: '/accounting/reports', label: 'All Reports' },
      { to: '/accounting/reports/view/profit_and_loss', label: 'Profit and Loss' },
      { to: '/accounting/reports/view/balance_sheet', label: 'Balance Sheet' },
      { to: '/accounting/reports/view/cash_flow', label: 'Cash Flow Statement' },
      { to: '/accounting/reports/view/ar_ageing_summary', label: 'AR Ageing' },
      { to: '/accounting/reports/view/ap_ageing_summary', label: 'AP Ageing' },
      { to: '/accounting/reports/trial-balance', label: 'Trial Balance' },
      { to: '/accounting/reports/general-ledger', label: 'General Ledger' },
      { to: '/accounting/reports/schedules', label: 'Scheduled Reports' },
    ],
  },
];

/** Which menu link a path belongs to (the longest link that is a prefix of it). */
export function linkFor(pathname: string): { group: MenuGroup | null; link: MenuLink } | null {
  const path = pathname.replace(/\/+$/, '') || '/accounting';
  let best: { group: MenuGroup | null; link: MenuLink } | null = null;
  const consider = (group: MenuGroup | null, link: MenuLink) => {
    const hit = link.end ? path === link.to : path === link.to || path.startsWith(`${link.to}/`);
    if (hit && (!best || link.to.length > best.link.to.length)) best = { group, link };
  };
  TOP_LINKS.forEach((l) => consider(null, l));
  MENU.forEach((g) => g.links.forEach((l) => consider(g, l)));
  // Pages under a link that is matched exactly ("end") still belong to it: /tax/tds/123.
  if (!best)
    MENU.forEach((g) =>
      g.links.forEach((l) => {
        if (path.startsWith(`${l.to}/`) && (!best || l.to.length > best.link.to.length))
          best = { group: g, link: l };
      }),
    );
  return best;
}

/** Books › Sales › Invoices (› the record, when a record is open). */
export function crumbsFor(pathname: string): Array<{ label: string; to?: string }> {
  const hit = linkFor(pathname);
  const crumbs: Array<{ label: string; to?: string }> = [{ label: 'Books', to: '/accounting' }];
  if (!hit) return crumbs;
  if (hit.group) crumbs.push({ label: hit.group.heading });
  const path = pathname.replace(/\/+$/, '');
  if (path === hit.link.to) crumbs.push({ label: hit.link.label });
  else {
    crumbs.push({ label: hit.link.label, to: hit.link.to });
    const rest = path.slice(hit.link.to.length + 1).split('/');
    crumbs.push({
      label: rest.includes('new') ? 'New' : rest.includes('edit') ? 'Edit' : 'Details',
    });
  }
  return crumbs;
}
