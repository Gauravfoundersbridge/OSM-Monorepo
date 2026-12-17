/**
 * Period close (Spec 3 §8.3) and control tie-outs, pure parts: the checklist, what makes a
 * month ready for a soft close, and the ageing of open items.
 */
export type ItemKind = 'auto' | 'manual';

export interface CloseItemDefinition {
  key: string;
  title: string;
  /** One line on what to do, for someone new to closing books. */
  help: string;
  kind: ItemKind;
  /** Auto items that must be clean: they cannot be ticked by hand. */
  blocking: boolean;
  /** Web route to fix it. */
  link: string | null;
}

export const CLOSE_ITEMS: CloseItemDefinition[] = [
  {
    key: 'banks_reconciled',
    title: 'Bank accounts reconciled',
    help: 'Every bank account has a completed reconciliation up to the month end.',
    kind: 'auto',
    blocking: true,
    link: '/accounting/banking',
  },
  {
    key: 'uncategorised_zero',
    title: 'No uncategorised bank lines',
    help: 'Each imported bank line up to the month end is matched, categorised or excluded.',
    kind: 'auto',
    blocking: true,
    link: '/accounting/banking',
  },
  {
    key: 'exceptions_zero',
    title: 'No posting exceptions',
    help: 'Events from OMS, WMS and Recon that could not post are fixed and replayed, or ignored with a reason.',
    kind: 'auto',
    blocking: true,
    link: '/accounting/exceptions',
  },
  {
    key: 'controls_tied',
    title: 'Control accounts tie',
    help: 'Marketplace, gateway, COD, GRNI and advance accounts: every rupee belongs to an order, AWB, document or settlement.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/close/tie-outs',
  },
  {
    key: 'unbilled_grn',
    title: 'Unbilled goods received reviewed',
    help: 'Goods received without the vendor’s bill: chase the bills; the GRNI balance is the accrual.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/purchase-receives',
  },
  {
    key: 'courier_accrued',
    title: 'Courier freight invoiced or accrued',
    help: 'Shipments picked up more than 30 days ago still waiting for the courier’s invoice.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/close/tie-outs',
  },
  {
    key: 'settlements_ingested',
    title: 'Settlements for the month received from Recon',
    help: 'Marketplace, gateway and COD settlements paid in the month have reached Books.',
    kind: 'manual',
    blocking: false,
    link: null,
  },
  {
    key: 'inventory_tied',
    title: 'Inventory value agreed with WMS',
    help: 'Inventory in the trial balance equals the WMS valuation report at the month end.',
    kind: 'manual',
    blocking: false,
    link: '/accounting/reports/trial-balance',
  },
  {
    key: 'recurring_posted',
    title: 'Depreciation, prepaid and provision journals posted',
    help: 'Recurring journals due by the month end have run.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/recurring',
  },
  {
    key: 'fx_revalued',
    title: 'Foreign balances revalued',
    help: 'Open invoices and bills in foreign currency revalued at the month-end rate.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/fx/revaluations',
  },
  {
    key: 'gst_reviewed',
    title: 'GST returns prepared',
    help: 'GSTR-1 and GSTR-3B of the month prepared (or filed) for each GST registration.',
    kind: 'auto',
    blocking: false,
    link: '/accounting/gst',
  },
  {
    key: 'tds_paid',
    title: 'TDS deducted and paid',
    help: 'TDS deducted in the month is covered by a challan (due on the 7th of the next month).',
    kind: 'auto',
    blocking: false,
    link: '/accounting/tax/tds/challans',
  },
  {
    key: 'msme_overdue',
    title: 'MSME bills overdue reviewed',
    help: 'Bills of micro and small enterprises unpaid beyond 45 days (MSMED Act; s.43B(h) disallows the expense).',
    kind: 'auto',
    blocking: false,
    link: '/accounting/bills',
  },
  {
    key: 'intercompany',
    title: 'Intercompany balances agreed',
    help: 'Balances with group companies agree with their books (or not applicable).',
    kind: 'manual',
    blocking: false,
    link: null,
  },
  {
    key: 'pnl_reviewed',
    title: 'P&L and balance sheet reviewed',
    help: 'Read both reports for the month and write what you checked in the note.',
    kind: 'manual',
    blocking: false,
    link: '/accounting/reports/trial-balance',
  },
];

export type Evaluation =
  | { state: 'ok'; count: number; amountPaise?: number; detail: string }
  | { state: 'attention'; count: number; amountPaise?: number; detail: string }
  | { state: 'manual'; count: 0; detail: string };

export type ItemStatus = 'open' | 'done' | 'not_applicable';

export interface ItemProgress {
  key: string;
  status: ItemStatus;
  evaluation: Evaluation;
  note: string | null;
}

/** An item counts as done when clean, or ticked by hand (blocking ones only when clean). */
export function itemDone(def: CloseItemDefinition, p: ItemProgress): boolean {
  if (def.kind === 'auto' && p.evaluation.state === 'ok') return true;
  if (def.blocking) return false;
  return p.status === 'done' || p.status === 'not_applicable';
}

/** Problems that stop a soft close; empty when the month can be soft-closed. */
export function softCloseProblems(items: ItemProgress[]): string[] {
  const problems: string[] = [];
  for (const def of CLOSE_ITEMS) {
    const p = items.find((i) => i.key === def.key);
    if (!p) continue;
    if (!itemDone(def, p))
      problems.push(
        def.blocking ? `${def.title}: ${p.evaluation.detail}` : `${def.title} is not done yet`,
      );
    if (def.key === 'pnl_reviewed' && p.status === 'done' && !p.note?.trim())
      problems.push('Write what you checked in the P&L review note');
  }
  return problems;
}

export const AGE_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function bucketOf(days: number): AgeBucket {
  return days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
}

/**
 * How each control account ties. `items`: every rupee must carry a reference (order, AWB,
 * document, settlement). `balance`: tied elsewhere (TDS to 26AS, TCS to the GST portal,
 * inventory to WMS), shown with its balance only.
 */
export function tieModeOf(
  systemKey: string | null,
  controlKind: string | null,
): 'items' | 'balance' {
  if (controlKind === 'location') return 'balance';
  const key = systemKey ?? '';
  if (
    /^(tds_receivable|tds_receivable_194o|tcs_receivable_gst|tcs_receivable_206c|employee_reimbursements|chargeback_receivable)(\.|$)/.test(
      key,
    )
  )
    return 'balance';
  return 'items';
}

/** Open item references a person can read: "Order ORD-1", "AWB DLV1", "Invoice". */
export const REFERENCE_LABELS: Record<string, string> = {
  order: 'Order',
  awb: 'AWB',
  settlement: 'Settlement',
  courier_invoice: 'Courier invoice',
  invoice: 'Invoice',
  bill: 'Bill',
  credit_note: 'Credit note',
  vendor_credit: 'Vendor credit',
  payment: 'Payment received',
  payment_made: 'Payment made',
  purchase_receive: 'Goods received',
  transfer: 'Transfer',
};
