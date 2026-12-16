/**
 * Rules for the documents before an invoice (Spec 3 §5): estimates, sales orders and delivery
 * challans. None of them is accounting; the invoice they become is. Pure functions, no I/O.
 */

export type SalesDocumentKind = 'estimate' | 'sales_order' | 'challan';

/**
 * Stored status. Estimates: draft → sent → accepted / declined → converted. Sales orders and
 * challans: draft → open → (closed | cancelled | returned). How much is invoiced is not stored:
 * it is read from the invoices made from the lines.
 */
export type SalesDocumentStatus =
  | 'draft'
  | 'sent'
  | 'accepted'
  | 'declined'
  | 'converted'
  | 'open'
  | 'closed'
  | 'cancelled'
  | 'returned';

export type SalesDocumentDisplayStatus =
  SalesDocumentStatus | 'expired' | 'confirmed' | 'delivered' | 'partially_invoiced' | 'invoiced';

export const KIND_LABELS: Record<SalesDocumentKind, string> = {
  estimate: 'Estimate',
  sales_order: 'Sales order',
  challan: 'Delivery challan',
};

/** Numbering series per kind (`EST/26-27/00001`, `SO/…`, `DC/…`). */
export const SERIES: Record<SalesDocumentKind, string> = {
  estimate: 'estimate',
  sales_order: 'sales_order',
  challan: 'delivery_challan',
};

/** Delivery challan purposes (CGST Rule 55). */
export const CHALLAN_TYPES = [
  'supply_on_approval',
  'job_work',
  'stock_transfer',
  'exhibition',
  'supply_of_liquid_gas',
  'other',
] as const;
export type ChallanType = (typeof CHALLAN_TYPES)[number];

export interface LineProgress {
  quantity: number;
  invoicedQuantity: number;
}

/** How far the lines are invoiced: none, part or all. */
export function invoicedState(lines: LineProgress[]): 'none' | 'part' | 'all' {
  const invoiced = lines.filter((l) => l.invoicedQuantity > 0);
  if (!invoiced.length) return 'none';
  return lines.every((l) => l.invoicedQuantity >= l.quantity) ? 'all' : 'part';
}

/** What the lists and the document show. */
export function displayStatus(
  doc: { kind: SalesDocumentKind; status: SalesDocumentStatus; expiryDate: string | null },
  lines: LineProgress[],
  today: string,
): SalesDocumentDisplayStatus {
  if (doc.kind === 'estimate') {
    if (doc.status === 'sent' && doc.expiryDate && doc.expiryDate < today) return 'expired';
    return doc.status;
  }
  if (doc.status !== 'open' && doc.status !== 'closed') return doc.status;
  const state = invoicedState(lines);
  if (state === 'all') return 'invoiced';
  if (doc.status === 'closed') return 'closed';
  if (state === 'part') return 'partially_invoiced';
  return doc.kind === 'sales_order' ? 'confirmed' : 'delivered';
}

export type SalesDocumentAction =
  | 'edit'
  | 'delete'
  | 'issue'
  | 'accept'
  | 'decline'
  | 'convert_to_invoice'
  | 'convert_to_sales_order'
  | 'close'
  | 'reopen'
  | 'cancel'
  | 'mark_returned';

/**
 * Which actions a document allows now. `issue` numbers a draft: estimates "mark as sent",
 * sales orders "confirm", challans "issue". `hasInvoices` counts invoices not void.
 */
export function allowedActions(
  doc: { kind: SalesDocumentKind; status: SalesDocumentStatus },
  lines: LineProgress[],
  hasInvoices: boolean,
): SalesDocumentAction[] {
  const state = invoicedState(lines);
  const out: SalesDocumentAction[] = [];
  const { kind, status } = doc;
  if (status === 'draft') out.push('edit', 'delete', 'issue');
  if (kind === 'estimate') {
    if (status === 'sent' || status === 'accepted' || status === 'declined') out.push('edit');
    if (status === 'sent' || status === 'declined') out.push('accept');
    if (status === 'sent' || status === 'accepted') out.push('decline');
    if (status === 'sent' || status === 'accepted')
      out.push('convert_to_invoice', 'convert_to_sales_order');
    return out;
  }
  if (status === 'open') {
    if (!hasInvoices) out.push('edit');
    if (state !== 'all') out.push('convert_to_invoice', 'close');
    if (kind === 'sales_order' && !hasInvoices) out.push('cancel');
    if (kind === 'challan' && state !== 'all') out.push('mark_returned');
  }
  if (status === 'closed' && state !== 'all') out.push('reopen');
  return out;
}

export interface ConvertLine {
  lineId: string;
  quantity: number;
}

/**
 * Lines to put on an invoice made from a sales order or challan. Empty request → everything
 * not yet invoiced. Each quantity must be above 0 and within what is left on its line.
 */
export function linesToInvoice(
  lines: Array<LineProgress & { id: string; lineNo: number }>,
  requested: ConvertLine[] | undefined,
): { lines: ConvertLine[]; problems: string[] } {
  const problems: string[] = [];
  if (!requested?.length) {
    const all = lines
      .map((l) => ({ lineId: l.id, quantity: round4(l.quantity - l.invoicedQuantity) }))
      .filter((l) => l.quantity > 0);
    if (!all.length) problems.push('Everything on this document is already invoiced');
    return { lines: all, problems };
  }
  const seen = new Set<string>();
  for (const r of requested) {
    const line = lines.find((l) => l.id === r.lineId);
    if (!line) {
      problems.push(`Line ${r.lineId} is not on this document`);
      continue;
    }
    if (seen.has(r.lineId)) problems.push(`Line ${line.lineNo} is listed twice`);
    seen.add(r.lineId);
    const left = round4(line.quantity - line.invoicedQuantity);
    if (!(r.quantity > 0)) problems.push(`Line ${line.lineNo}: quantity must be above 0`);
    else if (r.quantity > left)
      problems.push(`Line ${line.lineNo}: only ${left} left to invoice, not ${r.quantity}`);
  }
  return { lines: requested.filter((r) => r.quantity > 0), problems };
}

/** Default expiry of an estimate: date + validity days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
