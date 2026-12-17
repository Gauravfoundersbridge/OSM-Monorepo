import { ReportColumn } from './report-model';

/**
 * B8b registers (Spec 3 §16): reports that are a list or a grouped sum of documents or
 * journal lines, each one SQL query plus its columns. The service runs the query inside
 * the organisation's context (row-level security), turns each row into a report row and
 * adds a Total row over the money columns.
 *
 * Every query takes $1 organisation, $2 company, $3 from, $4 to (as-of reports: both the
 * date), $5 an optional account, $6 an optional customer or vendor, $7 the most lines a
 * long list returns (5,000 on screen; more in the auditor pack). Columns besides the
 * report's own may steer the row: `_kind` + `_id` open a document, `_account` the ledger,
 * `_party` the customer's or vendor's detail report, `_style` and `_level` its look.
 */

export interface RegisterDef {
  code: string;
  dates: 'period' | 'as_of' | 'today';
  columns: ReportColumn[];
  sql: string;
  /** Leave out the Total row (lists where a sum means nothing). */
  noTotal?: boolean;
  /** For `_party` drills: the report that shows one party's lines. */
  partyReport?: string;
  /** Shown under the table. */
  note?: string;
  /** Money columns not added up in the Total row (averages, running balances). */
  noSum?: string[];
  /** The Total row is compared with this control account's balance on the last day. */
  control?: 'accounts_receivable' | 'accounts_payable';
  /** Columns holding a GST state code, shown as "27 · Maharashtra" (the label column included). */
  stateKeys?: string[];
}

const text = (key: string, label: string): ReportColumn => ({ key, label, kind: 'text' });
const date = (key: string, label: string): ReportColumn => ({ key, label, kind: 'date' });
const money = (key: string, label: string): ReportColumn => ({ key, label, kind: 'money' });
const num = (key: string, label: string): ReportColumn => ({ key, label, kind: 'number' });

/** Customer or vendor name. */
const PARTY = (col: string) =>
  `COALESCE((SELECT c.display_name FROM books.contacts c WHERE c.id = ${col}), '—')`;
const PERIOD = (col: string) => `${col} BETWEEN $3 AND $4`;
const ACCOUNT_FILTER = (col: string) => `($5::uuid IS NULL OR ${col} = $5::uuid)`;
const PARTY_FILTER = (col: string) => `($6::uuid IS NULL OR ${col} = $6::uuid)`;
const ORG = (alias: string) => `${alias}.organisation_id = $1 AND ${alias}.entity_id = $2`;
const TAX = (a: string) =>
  `${a}.cgst_paise::bigint AS cgst, ${a}.sgst_paise::bigint AS sgst, ${a}.igst_paise::bigint AS igst, ${a}.cess_paise::bigint AS cess`;
const TAX_COLUMNS = [
  money('cgst', 'CGST'),
  money('sgst', 'SGST'),
  money('igst', 'IGST'),
  money('cess', 'Cess'),
];

export const REGISTERS: RegisterDef[] = [
  // ------------------------------------------------------------------ sales
  {
    code: 'sales_by_customer',
    dates: 'period',
    partyReport: 'invoice_register',
    columns: [
      text('label', 'Customer'),
      num('count', 'Invoices'),
      money('sales', 'Sales'),
      money('returns', 'Credit notes'),
      money('net', 'Net sales'),
      money('tax', 'GST'),
      money('total', 'Net sales with GST'),
    ],
    sql: `
      WITH s AS (
        SELECT customer_id, 1 AS n, taxable_paise AS sales, 0 AS returns,
               cgst_paise + sgst_paise + igst_paise + cess_paise AS tax, total_paise AS total
          FROM books.invoices i WHERE ${ORG('i')} AND i.status = 'posted' AND ${PERIOD('i.invoice_date')}
        UNION ALL
        SELECT customer_id, 0, 0, taxable_paise, -(cgst_paise + sgst_paise + igst_paise + cess_paise), -total_paise
          FROM books.credit_notes n WHERE ${ORG('n')} AND n.status = 'posted' AND ${PERIOD('n.credit_note_date')})
      SELECT ${PARTY('customer_id')} AS label, customer_id AS _party, sum(n)::int AS count,
             sum(sales)::bigint AS sales, sum(returns)::bigint AS returns,
             (sum(sales) - sum(returns))::bigint AS net, sum(tax)::bigint AS tax, sum(total)::bigint AS total
        FROM s WHERE ${PARTY_FILTER('customer_id')} GROUP BY customer_id ORDER BY net DESC, label`,
  },
  {
    code: 'sales_by_item',
    dates: 'period',
    columns: [
      text('label', 'Item'),
      text('sku', 'SKU'),
      num('qty', 'Quantity sold'),
      money('sales', 'Sales'),
      money('returns', 'Credit notes'),
      money('net', 'Net sales'),
      money('avg', 'Average price'),
    ],
    noSum: ['avg'],
    sql: `
      WITH s AS (
        SELECT l.item_id, l.description, l.quantity AS qty, l.taxable_paise AS sales, 0 AS returns
          FROM books.invoice_lines l JOIN books.invoices i ON i.id = l.invoice_id
         WHERE ${ORG('i')} AND i.status = 'posted' AND ${PERIOD('i.invoice_date')}
        UNION ALL
        SELECT l.item_id, l.description, -l.quantity, 0, l.taxable_paise
          FROM books.credit_note_lines l JOIN books.credit_notes n ON n.id = l.credit_note_id
         WHERE ${ORG('n')} AND n.status = 'posted' AND ${PERIOD('n.credit_note_date')})
      SELECT COALESCE(it.name, min(s.description), 'Without an item') AS label, it.sku,
             round(sum(s.qty))::bigint AS qty, sum(s.sales)::bigint AS sales, sum(s.returns)::bigint AS returns,
             (sum(s.sales) - sum(s.returns))::bigint AS net,
             CASE WHEN sum(s.qty) > 0 THEN round((sum(s.sales) - sum(s.returns)) / sum(s.qty))::bigint END AS avg
        FROM s LEFT JOIN books.items it ON it.id = s.item_id
       GROUP BY it.id, it.name, it.sku ORDER BY net DESC, label`,
  },
  {
    code: 'sales_by_state',
    dates: 'period',
    columns: [
      text('label', 'Place of supply'),
      num('count', 'Invoices'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('total', 'Total'),
    ],
    sql: `
      WITH s AS (
        SELECT place_of_supply AS pos, 1 AS n, taxable_paise AS taxable, cgst_paise AS cgst, sgst_paise AS sgst,
               igst_paise AS igst, cess_paise AS cess, total_paise AS total
          FROM books.invoices i WHERE ${ORG('i')} AND i.status = 'posted' AND ${PERIOD('i.invoice_date')}
        UNION ALL
        SELECT place_of_supply, 0, -taxable_paise, -cgst_paise, -sgst_paise, -igst_paise, -cess_paise, -total_paise
          FROM books.credit_notes n WHERE ${ORG('n')} AND n.status = 'posted' AND ${PERIOD('n.credit_note_date')})
      SELECT COALESCE(pos, '—') AS label, sum(n)::int AS count, sum(taxable)::bigint AS taxable,
             sum(cgst)::bigint AS cgst, sum(sgst)::bigint AS sgst, sum(igst)::bigint AS igst,
             sum(cess)::bigint AS cess, sum(total)::bigint AS total
        FROM s GROUP BY pos ORDER BY taxable DESC`,
    note: 'Credit notes are taken off in the state of their place of supply.',
    stateKeys: ['label'],
  },
  {
    code: 'invoice_register',
    dates: 'period',
    columns: [
      text('label', 'Invoice'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('gstin', 'GSTIN'),
      text('pos', 'Place of supply'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('total', 'Total'),
      money('balance', 'Balance due'),
      text('status', 'Status'),
    ],
    sql: `
      SELECT COALESCE(i.invoice_no, 'Draft') AS label, 'invoice' AS _kind, i.id AS _id, i.invoice_date::text AS date,
             ${PARTY('i.customer_id')} AS party, i.customer_gstin AS gstin, i.place_of_supply AS pos,
             i.taxable_paise::bigint AS taxable, ${TAX('i')}, i.total_paise::bigint AS total,
             i.balance_paise::bigint AS balance,
             CASE WHEN i.balance_paise = 0 THEN 'Paid' WHEN i.balance_paise < i.total_paise THEN 'Part paid'
                  WHEN i.due_date < $4 THEN 'Overdue' ELSE 'Open' END AS status
        FROM books.invoices i
       WHERE ${ORG('i')} AND i.status = 'posted' AND ${PERIOD('i.invoice_date')} AND ${PARTY_FILTER('i.customer_id')}
       ORDER BY i.invoice_date, i.invoice_no`,
    note: 'Balances are as of today.',
    stateKeys: ['pos'],
  },
  {
    code: 'credit_note_register',
    dates: 'period',
    columns: [
      text('label', 'Credit note'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('against', 'Against invoice'),
      text('reason', 'Reason'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('total', 'Total'),
      money('balance', 'Not yet used'),
    ],
    sql: `
      SELECT COALESCE(n.credit_note_no, 'Draft') AS label, 'credit_note' AS _kind, n.id AS _id,
             n.credit_note_date::text AS date, ${PARTY('n.customer_id')} AS party,
             COALESCE((SELECT i.invoice_no FROM books.invoices i WHERE i.id = n.invoice_id), n.original_invoice_no) AS against,
             n.reason, n.taxable_paise::bigint AS taxable, ${TAX('n')}, n.total_paise::bigint AS total,
             n.balance_paise::bigint AS balance
        FROM books.credit_notes n
       WHERE ${ORG('n')} AND n.status = 'posted' AND ${PERIOD('n.credit_note_date')} AND ${PARTY_FILTER('n.customer_id')}
       ORDER BY n.credit_note_date, n.credit_note_no`,
  },
  {
    code: 'sales_order_status',
    dates: 'period',
    columns: [
      text('label', 'Document'),
      text('kind', 'Type'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('status', 'Status'),
      money('total', 'Total'),
      text('invoice', 'Invoiced as'),
    ],
    sql: `
      SELECT COALESCE(d.document_no, 'Draft') AS label, d.kind AS _kind, d.id AS _id,
             CASE d.kind WHEN 'estimate' THEN 'Estimate' ELSE 'Sales order' END AS kind,
             d.document_date::text AS date, ${PARTY('d.customer_id')} AS party, initcap(replace(d.status, '_', ' ')) AS status,
             d.total_paise::bigint AS total,
             (SELECT i.invoice_no FROM books.invoices i WHERE i.id = d.converted_invoice_id) AS invoice
        FROM books.sales_documents d
       WHERE ${ORG('d')} AND d.kind IN ('estimate', 'sales_order') AND ${PERIOD('d.document_date')}
         AND ${PARTY_FILTER('d.customer_id')}
       ORDER BY d.document_date, d.document_no`,
  },
  {
    code: 'challan_register',
    dates: 'period',
    columns: [
      text('label', 'Challan'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('type', 'Type'),
      text('status', 'Status'),
      money('total', 'Value'),
      text('invoice', 'Invoiced as'),
    ],
    sql: `
      SELECT COALESCE(d.document_no, 'Draft') AS label, 'challan' AS _kind, d.id AS _id,
             d.document_date::text AS date, ${PARTY('d.customer_id')} AS party,
             initcap(replace(COALESCE(d.challan_type, ''), '_', ' ')) AS type, initcap(replace(d.status, '_', ' ')) AS status,
             d.total_paise::bigint AS total,
             (SELECT i.invoice_no FROM books.invoices i WHERE i.id = d.converted_invoice_id) AS invoice
        FROM books.sales_documents d
       WHERE ${ORG('d')} AND d.kind = 'challan' AND ${PERIOD('d.document_date')} AND ${PARTY_FILTER('d.customer_id')}
       ORDER BY d.document_date, d.document_no`,
  },
  {
    code: 'recurring_invoice_details',
    dates: 'today',
    noTotal: true,
    columns: [
      text('label', 'Profile'),
      text('party', 'Customer'),
      text('every', 'Repeats'),
      date('next', 'Next invoice'),
      date('last', 'Last invoice'),
      num('runs', 'Invoices made'),
      text('status', 'Status'),
      money('total', 'Amount'),
    ],
    sql: `
      SELECT r.name AS label, 'recurring_invoice' AS _kind, r.id AS _id, ${PARTY('r.customer_id')} AS party,
             'Every ' || CASE WHEN r.every > 1 THEN r.every || ' ' ELSE '' END ||
               CASE r.frequency WHEN 'daily' THEN 'day' WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month'
                    WHEN 'quarterly' THEN 'quarter' WHEN 'half_yearly' THEN 'half year' ELSE 'year' END ||
               CASE WHEN r.every > 1 THEN 's' ELSE '' END AS every,
             r.next_run_date::text AS next, r.last_run_date::text AS last, r.runs_count AS runs,
             initcap(r.status) AS status, r.total_paise::bigint AS total
        FROM books.recurring_invoices r WHERE ${ORG('r')} AND ${PARTY_FILTER('r.customer_id')}
       ORDER BY r.status, r.next_run_date`,
  },
  {
    code: 'payments_received_register',
    dates: 'period',
    columns: [
      text('label', 'Payment'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('mode', 'Mode'),
      text('reference', 'Reference'),
      money('amount', 'Amount'),
      money('tds', 'TDS deducted'),
      money('charges', 'Bank charges'),
      money('applied', 'Applied to invoices'),
      money('unapplied', 'Not yet applied'),
    ],
    sql: `
      SELECT p.payment_no AS label, 'payment' AS _kind, p.id AS _id, p.payment_date::text AS date,
             ${PARTY('p.customer_id')} AS party, initcap(replace(p.mode, '_', ' ')) AS mode,
             COALESCE(p.reference_no, p.cheque_no) AS reference, p.amount_paise::bigint AS amount,
             p.tds_paise::bigint AS tds, p.bank_charges_paise::bigint AS charges,
             p.applied_paise::bigint AS applied, p.unapplied_paise::bigint AS unapplied
        FROM books.payments_received p
       WHERE ${ORG('p')} AND p.status = 'posted' AND ${PERIOD('p.payment_date')} AND ${PARTY_FILTER('p.customer_id')}
       ORDER BY p.payment_date, p.payment_no`,
  },
  {
    code: 'refund_history',
    dates: 'period',
    columns: [
      text('label', 'Refunded from'),
      date('date', 'Date'),
      text('party', 'Customer'),
      text('mode', 'Mode'),
      text('reference', 'Reference'),
      money('amount', 'Amount refunded'),
    ],
    sql: `
      SELECT CASE a.source_kind WHEN 'payment' THEN 'Payment ' || p.payment_no ELSE 'Credit note ' || n.credit_note_no END AS label,
             a.source_kind AS _kind, COALESCE(a.payment_id, a.credit_note_id) AS _id, a.applied_date::text AS date,
             ${PARTY('a.customer_id')} AS party, initcap(replace(COALESCE(a.refund_mode, ''), '_', ' ')) AS mode,
             a.reference_no AS reference, a.amount_paise::bigint AS amount
        FROM books.receivable_applications a
        LEFT JOIN books.payments_received p ON p.id = a.payment_id
        LEFT JOIN books.credit_notes n ON n.id = a.credit_note_id
       WHERE ${ORG('a')} AND a.target_kind = 'refund' AND a.status = 'active' AND ${PERIOD('a.applied_date')}
         AND ${PARTY_FILTER('a.customer_id')}
       ORDER BY a.applied_date`,
  },
  // ------------------------------------------------------------------ receivables
  {
    code: 'customer_balance_summary',
    dates: 'period',
    partyReport: 'invoice_register',
    columns: [
      text('label', 'Customer'),
      money('opening', 'Opening balance'),
      money('invoiced', 'Invoiced'),
      money('received', 'Received and credited'),
      money('closing', 'Closing balance'),
    ],
    sql: `
      SELECT ${PARTY('l.party_id')} AS label, l.party_id AS _party,
             COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE l.journal_date < $3), 0)::bigint AS opening,
             COALESCE(sum(l.debit_base_paise) FILTER (WHERE l.journal_date >= $3), 0)::bigint AS invoiced,
             COALESCE(sum(l.credit_base_paise) FILTER (WHERE l.journal_date >= $3), 0)::bigint AS received,
             sum(l.debit_base_paise - l.credit_base_paise)::bigint AS closing
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.account_type = 'accounts_receivable'
       WHERE ${ORG('l')} AND l.journal_date <= $4 AND ${PARTY_FILTER('l.party_id')}
       GROUP BY l.party_id
      HAVING sum(l.debit_base_paise - l.credit_base_paise) <> 0
          OR sum(l.debit_base_paise + l.credit_base_paise) FILTER (WHERE l.journal_date >= $3) <> 0
       ORDER BY closing DESC, label`,
    note: 'From the accounts receivable ledger.',
    control: 'accounts_receivable',
  },
  {
    code: 'customer_balances',
    dates: 'today',
    partyReport: 'invoice_register',
    columns: [
      text('label', 'Customer'),
      money('invoiced', 'Unpaid invoices'),
      money('credits', 'Credits not yet used'),
      money('balance', 'Balance'),
    ],
    sql: `
      WITH s AS (
        SELECT customer_id, balance_paise AS invoiced, 0 AS credits FROM books.invoices i
         WHERE ${ORG('i')} AND i.status = 'posted' AND i.balance_paise <> 0
        UNION ALL
        SELECT customer_id, 0, balance_paise FROM books.credit_notes n WHERE ${ORG('n')} AND n.status = 'posted' AND n.balance_paise <> 0
        UNION ALL
        SELECT customer_id, 0, unapplied_paise FROM books.payments_received p WHERE ${ORG('p')} AND p.status = 'posted' AND p.unapplied_paise <> 0)
      SELECT ${PARTY('customer_id')} AS label, customer_id AS _party, sum(invoiced)::bigint AS invoiced,
             sum(credits)::bigint AS credits, (sum(invoiced) - sum(credits))::bigint AS balance
        FROM s WHERE ${PARTY_FILTER('customer_id')} GROUP BY customer_id ORDER BY balance DESC, label`,
    note: 'Today’s balances: unpaid invoices less credit notes and payments not yet set against an invoice.',
  },
  {
    code: 'vendor_balances',
    dates: 'today',
    partyReport: 'bill_register',
    columns: [
      text('label', 'Vendor'),
      money('billed', 'Unpaid bills'),
      money('credits', 'Credits and advances not yet used'),
      money('balance', 'Balance'),
    ],
    sql: `
      WITH s AS (
        SELECT vendor_id, balance_paise AS billed, 0 AS credits FROM books.bills b
         WHERE ${ORG('b')} AND b.status = 'posted' AND b.balance_paise <> 0
        UNION ALL
        SELECT vendor_id, 0, balance_paise FROM books.vendor_credits v WHERE ${ORG('v')} AND v.status = 'posted' AND v.balance_paise <> 0
        UNION ALL
        SELECT vendor_id, 0, unapplied_paise FROM books.payments_made p WHERE ${ORG('p')} AND p.status = 'posted' AND p.unapplied_paise <> 0)
      SELECT ${PARTY('vendor_id')} AS label, vendor_id AS _party, sum(billed)::bigint AS billed,
             sum(credits)::bigint AS credits, (sum(billed) - sum(credits))::bigint AS balance
        FROM s WHERE ${PARTY_FILTER('vendor_id')} GROUP BY vendor_id ORDER BY balance DESC, label`,
    note: 'Today’s balances: unpaid bills less vendor credits and advances paid.',
  },
  {
    code: 'unapplied_credits',
    dates: 'today',
    columns: [
      text('label', 'Document'),
      date('date', 'Date'),
      text('party', 'Customer'),
      money('total', 'Amount'),
      money('available', 'Available to apply'),
    ],
    sql: `
      SELECT 'Credit note ' || n.credit_note_no AS label, 'credit_note' AS _kind, n.id AS _id, n.credit_note_date::text AS date,
             ${PARTY('n.customer_id')} AS party, n.total_paise::bigint AS total, n.balance_paise::bigint AS available
        FROM books.credit_notes n
       WHERE ${ORG('n')} AND n.status = 'posted' AND n.balance_paise > 0 AND ${PARTY_FILTER('n.customer_id')}
      UNION ALL
      SELECT 'Payment ' || p.payment_no, 'payment', p.id, p.payment_date::text, ${PARTY('p.customer_id')},
             p.amount_paise::bigint, p.unapplied_paise::bigint
        FROM books.payments_received p
       WHERE ${ORG('p')} AND p.status = 'posted' AND p.unapplied_paise > 0 AND ${PARTY_FILTER('p.customer_id')}
       ORDER BY date`,
    note: 'Customer money not yet set against an invoice: apply it from the customer’s invoices or refund it.',
  },
  {
    code: 'dunning_history',
    dates: 'period',
    noTotal: true,
    columns: [
      text('label', 'Invoice'),
      date('date', 'Sent on'),
      text('party', 'Customer'),
      text('channel', 'Channel'),
      text('to', 'To'),
      text('status', 'Status'),
    ],
    sql: `
      SELECT COALESCE(m.document_no, '—') AS label, 'invoice' AS _kind, m.document_id AS _id,
             (m.created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date, ${PARTY('m.customer_id')} AS party,
             CASE m.channel WHEN 'whatsapp' THEN 'WhatsApp' ELSE 'Email' END AS channel,
             (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(m.to_addresses) x) AS "to",
             initcap(m.status) AS status
        FROM books.outbound_messages m
       WHERE ${ORG('m')} AND m.document_kind = 'reminder'
         AND (m.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4 AND ${PARTY_FILTER('m.customer_id')}
       ORDER BY m.created_at`,
  },
  {
    code: 'collections_forecast',
    dates: 'today',
    partyReport: 'invoice_register',
    columns: [
      text('label', 'Customer'),
      money('overdue', 'Overdue'),
      money('w1', 'Next 7 days'),
      money('w2', '8 – 30 days'),
      money('m2', '31 – 60 days'),
      money('later', 'Later'),
      money('total', 'Total due'),
    ],
    sql: `
      SELECT ${PARTY('i.customer_id')} AS label, i.customer_id AS _party,
             COALESCE(sum(i.balance_paise) FILTER (WHERE i.due_date < $4), 0)::bigint AS overdue,
             COALESCE(sum(i.balance_paise) FILTER (WHERE i.due_date BETWEEN $4 AND $4::date + 7), 0)::bigint AS w1,
             COALESCE(sum(i.balance_paise) FILTER (WHERE i.due_date BETWEEN $4::date + 8 AND $4::date + 30), 0)::bigint AS w2,
             COALESCE(sum(i.balance_paise) FILTER (WHERE i.due_date BETWEEN $4::date + 31 AND $4::date + 60), 0)::bigint AS m2,
             COALESCE(sum(i.balance_paise) FILTER (WHERE i.due_date > $4::date + 60), 0)::bigint AS later,
             sum(i.balance_paise)::bigint AS total
        FROM books.invoices i
       WHERE ${ORG('i')} AND i.status = 'posted' AND i.balance_paise > 0 AND ${PARTY_FILTER('i.customer_id')}
       GROUP BY i.customer_id ORDER BY total DESC`,
    note: 'Open invoices by when they fall due: what to expect in the bank, if customers pay on time.',
  },
  // ------------------------------------------------------------------ purchases and payables
  {
    code: 'purchases_by_vendor',
    dates: 'period',
    partyReport: 'bill_register',
    columns: [
      text('label', 'Vendor'),
      num('count', 'Bills'),
      money('purchases', 'Purchases'),
      money('returns', 'Vendor credits'),
      money('net', 'Net purchases'),
      money('itc', 'Input tax credit'),
      money('total', 'Net purchases with GST'),
    ],
    sql: `
      WITH s AS (
        SELECT vendor_id, 1 AS n, taxable_paise AS purchases, 0 AS returns, itc_paise AS itc, total_paise AS total
          FROM books.bills b WHERE ${ORG('b')} AND b.status = 'posted' AND ${PERIOD('b.bill_date')}
        UNION ALL
        SELECT vendor_id, 0, 0, taxable_paise, -itc_paise, -total_paise
          FROM books.vendor_credits v WHERE ${ORG('v')} AND v.status = 'posted' AND ${PERIOD('v.credit_date')})
      SELECT ${PARTY('vendor_id')} AS label, vendor_id AS _party, sum(n)::int AS count, sum(purchases)::bigint AS purchases,
             sum(returns)::bigint AS returns, (sum(purchases) - sum(returns))::bigint AS net,
             sum(itc)::bigint AS itc, sum(total)::bigint AS total
        FROM s WHERE ${PARTY_FILTER('vendor_id')} GROUP BY vendor_id ORDER BY net DESC, label`,
  },
  {
    code: 'purchases_by_item',
    dates: 'period',
    columns: [
      text('label', 'Item'),
      text('sku', 'SKU'),
      num('qty', 'Quantity bought'),
      money('amount', 'Amount'),
      money('avg', 'Average cost'),
    ],
    noSum: ['avg'],
    sql: `
      SELECT COALESCE(it.name, min(l.description), 'Without an item') AS label, it.sku,
             round(sum(l.quantity))::bigint AS qty, sum(l.taxable_paise)::bigint AS amount,
             CASE WHEN sum(l.quantity) > 0 THEN round(sum(l.taxable_paise) / sum(l.quantity))::bigint END AS avg
        FROM books.bill_lines l JOIN books.bills b ON b.id = l.bill_id
        LEFT JOIN books.items it ON it.id = l.item_id
       WHERE ${ORG('b')} AND b.status = 'posted' AND ${PERIOD('b.bill_date')}
       GROUP BY it.id, it.name, it.sku ORDER BY amount DESC, label`,
  },
  {
    code: 'bill_register',
    dates: 'period',
    columns: [
      text('label', 'Bill'),
      date('date', 'Date'),
      text('party', 'Vendor'),
      text('gstin', 'GSTIN'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('tds', 'TDS'),
      money('total', 'Total'),
      money('balance', 'Balance due'),
      text('status', 'Status'),
    ],
    sql: `
      SELECT b.bill_no AS label, 'bill' AS _kind, b.id AS _id, b.bill_date::text AS date, ${PARTY('b.vendor_id')} AS party,
             b.vendor_gstin AS gstin, b.taxable_paise::bigint AS taxable, ${TAX('b')}, b.tds_paise::bigint AS tds,
             b.total_paise::bigint AS total, b.balance_paise::bigint AS balance,
             CASE WHEN b.balance_paise = 0 THEN 'Paid' WHEN b.balance_paise < b.payable_paise THEN 'Part paid'
                  WHEN b.due_date < $4 THEN 'Overdue' ELSE 'Open' END AS status
        FROM books.bills b
       WHERE ${ORG('b')} AND b.status = 'posted' AND ${PERIOD('b.bill_date')} AND ${PARTY_FILTER('b.vendor_id')}
       ORDER BY b.bill_date, b.bill_no`,
    note: 'Balances are as of today.',
  },
  {
    code: 'vendor_credit_register',
    dates: 'period',
    columns: [
      text('label', 'Vendor credit'),
      date('date', 'Date'),
      text('party', 'Vendor'),
      text('reason', 'Reason'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('total', 'Total'),
      money('balance', 'Not yet used'),
    ],
    sql: `
      SELECT COALESCE(v.credit_no, 'Draft') AS label, 'vendor_credit' AS _kind, v.id AS _id, v.credit_date::text AS date,
             ${PARTY('v.vendor_id')} AS party, v.reason, v.taxable_paise::bigint AS taxable, ${TAX('v')},
             v.total_paise::bigint AS total, v.balance_paise::bigint AS balance
        FROM books.vendor_credits v
       WHERE ${ORG('v')} AND v.status = 'posted' AND ${PERIOD('v.credit_date')} AND ${PARTY_FILTER('v.vendor_id')}
       ORDER BY v.credit_date, v.credit_no`,
  },
  {
    code: 'expense_details',
    dates: 'period',
    columns: [
      text('label', 'Expense'),
      date('date', 'Date'),
      text('account', 'Category'),
      text('party', 'Vendor'),
      text('paid', 'Paid through'),
      money('amount', 'Amount'),
      money('tax', 'GST'),
      money('total', 'Total'),
    ],
    sql: `
      SELECT COALESCE(e.description, e.reference_no, 'Expense') AS label, 'expense' AS _kind, e.id AS _id,
             e.expense_date::text AS date, ea.name AS account,
             CASE WHEN e.vendor_id IS NULL THEN '—' ELSE ${PARTY('e.vendor_id')} END AS party, pa.name AS paid,
             e.amount_paise::bigint AS amount, (e.cgst_paise + e.sgst_paise + e.igst_paise + e.cess_paise)::bigint AS tax,
             e.total_paise::bigint AS total
        FROM books.expenses e
        JOIN books.accounts ea ON ea.id = e.expense_account_id
        JOIN books.accounts pa ON pa.id = e.paid_through_account_id
       WHERE ${ORG('e')} AND e.status = 'posted' AND ${PERIOD('e.expense_date')} AND ${ACCOUNT_FILTER('e.expense_account_id')}
       ORDER BY e.expense_date`,
  },
  {
    code: 'expenses_by_category',
    dates: 'period',
    columns: [text('label', 'Category'), text('code', 'Account'), money('amount', 'Amount')],
    sql: `
      SELECT a.name AS label, a.code, a.id AS _account,
             sum(l.debit_base_paise - l.credit_base_paise)::bigint AS amount
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.account_type IN ('expense', 'other_expense', 'cost_of_goods_sold')
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')}
       GROUP BY a.id, a.name, a.code HAVING sum(l.debit_base_paise - l.credit_base_paise) <> 0
       ORDER BY amount DESC`,
    note: 'Every expense account in the period, whether from expenses, bills, journals or automatic postings (the P&L’s expense side).',
  },
  {
    code: 'vendor_balance_summary',
    dates: 'period',
    partyReport: 'bill_register',
    columns: [
      text('label', 'Vendor'),
      money('opening', 'Opening balance'),
      money('billed', 'Billed'),
      money('paid', 'Paid and credited'),
      money('closing', 'Closing balance'),
    ],
    sql: `
      SELECT ${PARTY('l.party_id')} AS label, l.party_id AS _party,
             COALESCE(sum(l.credit_base_paise - l.debit_base_paise) FILTER (WHERE l.journal_date < $3), 0)::bigint AS opening,
             COALESCE(sum(l.credit_base_paise) FILTER (WHERE l.journal_date >= $3), 0)::bigint AS billed,
             COALESCE(sum(l.debit_base_paise) FILTER (WHERE l.journal_date >= $3), 0)::bigint AS paid,
             sum(l.credit_base_paise - l.debit_base_paise)::bigint AS closing
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.account_type = 'accounts_payable'
       WHERE ${ORG('l')} AND l.journal_date <= $4 AND ${PARTY_FILTER('l.party_id')}
       GROUP BY l.party_id
      HAVING sum(l.debit_base_paise - l.credit_base_paise) <> 0
          OR sum(l.debit_base_paise + l.credit_base_paise) FILTER (WHERE l.journal_date >= $3) <> 0
       ORDER BY closing DESC, label`,
    note: 'From the accounts payable ledger.',
    control: 'accounts_payable',
  },
  {
    code: 'payments_made_register',
    dates: 'period',
    columns: [
      text('label', 'Payment'),
      date('date', 'Date'),
      text('party', 'Vendor'),
      text('mode', 'Mode'),
      text('reference', 'Reference'),
      text('paid', 'Paid through'),
      money('amount', 'Amount'),
      money('applied', 'Applied to bills'),
      money('unapplied', 'Advance not yet applied'),
    ],
    sql: `
      SELECT p.payment_no AS label, 'payment_made' AS _kind, p.id AS _id, p.payment_date::text AS date,
             ${PARTY('p.vendor_id')} AS party, initcap(replace(p.mode, '_', ' ')) AS mode,
             COALESCE(p.reference_no, p.cheque_no) AS reference, a.name AS paid, p.amount_paise::bigint AS amount,
             p.applied_paise::bigint AS applied, p.unapplied_paise::bigint AS unapplied
        FROM books.payments_made p JOIN books.accounts a ON a.id = p.paid_through_account_id
       WHERE ${ORG('p')} AND p.status = 'posted' AND ${PERIOD('p.payment_date')} AND ${PARTY_FILTER('p.vendor_id')}
       ORDER BY p.payment_date, p.payment_no`,
  },
  {
    code: 'payment_run_register',
    dates: 'period',
    columns: [
      text('label', 'Payment run'),
      date('date', 'Payment date'),
      num('bills', 'Bills'),
      num('vendors', 'Vendors'),
      text('status', 'Status'),
      text('approved', 'Approved by'),
      money('total', 'Total'),
    ],
    sql: `
      SELECT r.run_no AS label, 'payment_run' AS _kind, r.id AS _id, r.payment_date::text AS date,
             (SELECT count(*) FROM books.payment_run_items x WHERE x.payment_run_id = r.id)::int AS bills,
             (SELECT count(DISTINCT x.vendor_id) FROM books.payment_run_items x WHERE x.payment_run_id = r.id)::int AS vendors,
             initcap(r.status) AS status, r.approved_by AS approved, r.total_paise::bigint AS total
        FROM books.payment_runs r WHERE ${ORG('r')} AND ${PERIOD('r.payment_date')}
       ORDER BY r.payment_date, r.run_no`,
  },
  {
    code: 'msme_outstanding',
    dates: 'today',
    columns: [
      text('label', 'Bill'),
      text('party', 'Vendor'),
      text('msme', 'MSME type'),
      date('date', 'Bill date'),
      date('due', 'Pay by (45 days)'),
      num('late', 'Days past 45'),
      money('balance', 'Balance due'),
    ],
    sql: `
      SELECT b.bill_no AS label, 'bill' AS _kind, b.id AS _id, ${PARTY('b.vendor_id')} AS party, initcap(c.msme_type) AS msme,
             b.bill_date::text AS date, COALESCE(b.msme_due_date, b.bill_date + 45)::text AS due,
             GREATEST($4::date - COALESCE(b.msme_due_date, b.bill_date + 45), 0) AS late, b.balance_paise::bigint AS balance
        FROM books.bills b JOIN books.contacts c ON c.id = b.vendor_id AND c.msme_type IS NOT NULL
       WHERE ${ORG('b')} AND b.status = 'posted' AND b.balance_paise > 0 AND ${PARTY_FILTER('b.vendor_id')}
       ORDER BY due`,
    note: 'Section 43B(h): bills of micro and small enterprises not paid within 45 days (or the agreed shorter term) are not deductible for income tax until paid.',
  },
  {
    code: 'purchase_order_status',
    dates: 'period',
    columns: [
      text('label', 'Purchase order'),
      date('date', 'Date'),
      text('party', 'Vendor'),
      date('expected', 'Expected'),
      text('status', 'Status'),
      money('total', 'Ordered'),
      money('received', 'Received'),
      money('billed', 'Billed'),
    ],
    sql: `
      SELECT COALESCE(o.po_no, 'Draft') AS label, 'purchase_order' AS _kind, o.id AS _id, o.po_date::text AS date,
             ${PARTY('o.vendor_id')} AS party, o.expected_date::text AS expected, initcap(o.status) AS status,
             o.total_paise::bigint AS total,
             COALESCE((SELECT sum(r.value_paise) FROM books.purchase_receives r WHERE r.purchase_order_id = o.id AND r.status = 'posted'), 0)::bigint AS received,
             COALESCE((SELECT sum(b.total_paise) FROM books.bills b WHERE b.purchase_order_id = o.id AND b.status = 'posted'), 0)::bigint AS billed
        FROM books.purchase_orders o
       WHERE ${ORG('o')} AND ${PERIOD('o.po_date')} AND ${PARTY_FILTER('o.vendor_id')}
       ORDER BY o.po_date, o.po_no`,
  },
  {
    code: 'grn_not_billed',
    dates: 'as_of',
    columns: [
      text('label', 'Goods received'),
      date('date', 'Received on'),
      text('party', 'Vendor'),
      text('po', 'Purchase order'),
      money('value', 'Received value'),
      money('billed', 'Billed'),
      money('open', 'Not yet billed'),
    ],
    sql: `
      SELECT r.receive_no AS label, 'purchase_receive' AS _kind, r.id AS _id, r.receive_date::text AS date,
             ${PARTY('r.vendor_id')} AS party, (SELECT o.po_no FROM books.purchase_orders o WHERE o.id = r.purchase_order_id) AS po,
             r.value_paise::bigint AS value, COALESCE(m.billed, 0)::bigint AS billed,
             (r.value_paise - COALESCE(m.billed, 0))::bigint AS open
        FROM books.purchase_receives r
        LEFT JOIN LATERAL (
          SELECT sum(x.value_paise) AS billed FROM books.bill_receive_matches x
            JOIN books.bills b ON b.id = x.bill_id AND b.status = 'posted' AND b.bill_date <= $4
           WHERE x.receive_id = r.id) m ON true
       WHERE ${ORG('r')} AND r.status = 'posted' AND r.receive_date <= $4 AND r.value_paise - COALESCE(m.billed, 0) <> 0
         AND ${PARTY_FILTER('r.vendor_id')}
       ORDER BY r.receive_date`,
    note: 'Goods received but not yet billed (GRNI): the vendor’s bill is still to come. The total should equal the GRNI account (see Control Account Tie-outs).',
  },
  {
    code: 'three_way_match_variances',
    dates: 'period',
    columns: [
      text('label', 'Bill'),
      date('date', 'Date'),
      text('party', 'Vendor'),
      text('po', 'Purchase order'),
      money('total', 'Bill total'),
      money('received', 'Matched to goods received'),
      text('note', 'Why accepted'),
    ],
    sql: `
      SELECT b.bill_no AS label, 'bill' AS _kind, b.id AS _id, b.bill_date::text AS date, ${PARTY('b.vendor_id')} AS party,
             (SELECT o.po_no FROM books.purchase_orders o WHERE o.id = b.purchase_order_id) AS po,
             b.total_paise::bigint AS total,
             COALESCE((SELECT sum(x.value_paise) FROM books.bill_receive_matches x WHERE x.bill_id = b.id), 0)::bigint AS received,
             b.match_note AS note
        FROM books.bills b
       WHERE ${ORG('b')} AND b.status = 'posted' AND b.match_status = 'variance_accepted' AND ${PERIOD('b.bill_date')}
       ORDER BY b.bill_date`,
    note: 'Bills whose price or quantity differed from the purchase order or goods received, and were accepted.',
  },
  {
    code: 'landed_cost_allocation',
    dates: 'period',
    columns: [
      text('label', 'Bill (freight, duty…)'),
      date('date', 'Bill date'),
      text('party', 'Vendor'),
      text('receive', 'Added to goods received'),
      money('amount', 'Amount added'),
    ],
    sql: `
      SELECT b.bill_no AS label, 'bill' AS _kind, b.id AS _id, b.bill_date::text AS date, ${PARTY('b.vendor_id')} AS party,
             r.receive_no AS receive, sum(x.amount_paise)::bigint AS amount
        FROM books.landed_cost_allocations x
        JOIN books.bills b ON b.id = x.bill_id AND b.status = 'posted'
        JOIN books.purchase_receives r ON r.id = x.receive_id
       WHERE ${ORG('b')} AND ${PERIOD('b.bill_date')}
       GROUP BY b.id, b.bill_no, b.bill_date, b.vendor_id, r.receive_no ORDER BY b.bill_date`,
  },
  // ------------------------------------------------------------------ banking
  {
    code: 'uncategorised_transactions',
    dates: 'period',
    columns: [
      text('label', 'Narration'),
      date('date', 'Date'),
      text('bank', 'Bank account'),
      text('reference', 'Reference'),
      money('deposit', 'Deposit'),
      money('withdrawal', 'Withdrawal'),
    ],
    sql: `
      SELECT left(t.narration, 120) AS label, 'bank_transaction' AS _kind, t.bank_account_id AS _id, t.txn_date::text AS date,
             ba.name AS bank, t.reference, t.credit_paise::bigint AS deposit, t.debit_paise::bigint AS withdrawal
        FROM books.bank_transactions t JOIN books.bank_accounts ba ON ba.id = t.bank_account_id
       WHERE ${ORG('t')} AND t.status = 'uncategorised' AND ${PERIOD('t.txn_date')} AND ${ACCOUNT_FILTER('ba.account_id')}
       ORDER BY t.txn_date`,
  },
  {
    code: 'matched_transactions_log',
    dates: 'period',
    noTotal: true,
    columns: [
      text('label', 'Narration'),
      date('date', 'Statement date'),
      text('bank', 'Bank account'),
      text('action', 'What was done'),
      text('who', 'By'),
      date('at', 'On'),
      money('amount', 'Amount'),
    ],
    sql: `
      SELECT left(t.narration, 100) AS label, t.txn_date::text AS date, ba.name AS bank,
             initcap(replace(g.action, '_', ' ')) AS action, g.actor AS who,
             (g.at AT TIME ZONE 'Asia/Kolkata')::date::text AS at, (t.credit_paise - t.debit_paise)::bigint AS amount
        FROM books.bank_action_log g
        JOIN books.bank_transactions t ON t.id = g.bank_transaction_id
        JOIN books.bank_accounts ba ON ba.id = t.bank_account_id
       WHERE ${ORG('g')} AND (g.at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4 AND ${ACCOUNT_FILTER('ba.account_id')}
       ORDER BY g.at`,
  },
  {
    code: 'loan_schedule',
    dates: 'today',
    columns: [
      text('label', 'Loan'),
      num('no', 'EMI no.'),
      date('due', 'Due'),
      money('emi', 'EMI'),
      money('principal', 'Principal'),
      money('interest', 'Interest'),
      money('balance', 'Balance after'),
      text('status', 'Status'),
    ],
    noSum: ['balance'],
    sql: `
      SELECT l.name AS label, i.installment_no AS no, i.due_date::text AS due, i.emi_paise::bigint AS emi,
             i.principal_paise::bigint AS principal, i.interest_paise::bigint AS interest,
             i.balance_after_paise::bigint AS balance,
             CASE WHEN i.status = 'paid' THEN 'Paid ' || to_char(i.paid_on, 'DD Mon YYYY')
                  WHEN i.due_date < $4 THEN 'Overdue' ELSE 'Due' END AS status
        FROM books.loan_installments i JOIN books.loans l ON l.id = i.loan_id
       WHERE ${ORG('l')} ORDER BY l.name, i.installment_no`,
  },
  {
    code: 'cheque_register',
    dates: 'period',
    columns: [
      text('label', 'Cheque no.'),
      date('date', 'Date'),
      text('direction', 'Received or issued'),
      text('party', 'Customer or vendor'),
      text('document', 'Payment'),
      money('amount', 'Amount'),
    ],
    sql: `
      SELECT p.cheque_no AS label, 'payment' AS _kind, p.id AS _id, COALESCE(p.cheque_date, p.payment_date)::text AS date,
             'Received' AS direction, ${PARTY('p.customer_id')} AS party, p.payment_no AS document, p.amount_paise::bigint AS amount
        FROM books.payments_received p
       WHERE ${ORG('p')} AND p.status = 'posted' AND p.cheque_no IS NOT NULL AND ${PERIOD('p.payment_date')}
      UNION ALL
      SELECT p.cheque_no, 'payment_made', p.id, p.payment_date::text, 'Issued', ${PARTY('p.vendor_id')}, p.payment_no,
             -p.amount_paise::bigint
        FROM books.payments_made p
       WHERE ${ORG('p')} AND p.status = 'posted' AND p.cheque_no IS NOT NULL AND ${PERIOD('p.payment_date')}
       ORDER BY date`,
    note: 'Issued cheques are shown negative.',
  },
  // ------------------------------------------------------------------ accountant
  {
    code: 'account_transactions',
    dates: 'period',
    columns: [
      text('label', 'Account'),
      date('date', 'Date'),
      text('journal', 'Entry'),
      text('source', 'From'),
      text('party', 'Customer or vendor'),
      text('description', 'Description'),
      money('debit', 'Debit'),
      money('credit', 'Credit'),
    ],
    sql: `
      SELECT a.code || ' ' || a.name AS label, 'journal' AS _kind, j.id AS _id, l.journal_date::text AS date,
             j.journal_no AS journal, initcap(replace(j.source_kind::text, '_', ' ')) AS source,
             CASE WHEN l.party_id IS NULL THEN NULL ELSE ${PARTY('l.party_id')} END AS party,
             COALESCE(l.description, j.narration) AS description,
             l.debit_base_paise::bigint AS debit, l.credit_base_paise::bigint AS credit
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')} AND ${ACCOUNT_FILTER('l.account_id')} AND ${PARTY_FILTER('l.party_id')}
       ORDER BY l.journal_date, j.posted_at, j.journal_no, l.line_no
       LIMIT $7`,
    note: 'On screen at most 5,000 lines: choose an account or shorter dates for more (the auditor pack has them all).',
  },
  {
    code: 'day_book',
    dates: 'period',
    columns: [
      text('label', 'Entry'),
      date('date', 'Date'),
      text('source', 'From'),
      text('narration', 'Narration'),
      text('status', 'Status'),
      money('amount', 'Amount'),
    ],
    sql: `
      SELECT j.journal_no AS label, 'journal' AS _kind, j.id AS _id, j.journal_date::text AS date,
             initcap(replace(j.source_kind::text, '_', ' ')) AS source, j.narration,
             CASE WHEN j.status = 'reversed' THEN 'Reversed' ELSE 'Posted' END AS status,
             j.total_debit_paise::bigint AS amount
        FROM books.journals j
       WHERE ${ORG('j')} AND j.status <> 'draft' AND ${PERIOD('j.journal_date')}
       ORDER BY j.journal_date, j.posted_at, j.journal_no
       LIMIT $7`,
    note: 'Every posted entry of the days chosen, in order (at most 5,000).',
  },
  {
    code: 'journal_report',
    dates: 'period',
    noTotal: true,
    columns: [
      text('label', 'Entry and accounts'),
      date('date', 'Date'),
      text('source', 'From'),
      money('debit', 'Debit'),
      money('credit', 'Credit'),
    ],
    sql: `
      SELECT label, _kind, _id, _style, _level, date, source, debit, credit FROM (
        SELECT j.journal_no || COALESCE(' · ' || j.narration, '') AS label, 'journal' AS _kind, j.id AS _id,
               'subtotal' AS _style, 0 AS _level, j.journal_date::text AS date,
               initcap(replace(j.source_kind::text, '_', ' ')) AS source, NULL::bigint AS debit, NULL::bigint AS credit,
               j.journal_date AS d, j.journal_no AS no, 0 AS line
          FROM books.journals j WHERE ${ORG('j')} AND j.status <> 'draft' AND ${PERIOD('j.journal_date')}
        UNION ALL
        SELECT a.code || ' ' || a.name, NULL, NULL, 'detail', 1, NULL, NULL,
               NULLIF(l.debit_base_paise, 0)::bigint, NULLIF(l.credit_base_paise, 0)::bigint, j.journal_date, j.journal_no, l.line_no
          FROM books.journal_lines l
          JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
          JOIN books.accounts a ON a.id = l.account_id
         WHERE ${ORG('j')} AND ${PERIOD('j.journal_date')}) x
       ORDER BY d, no, line
       LIMIT $7 * 2`,
  },
  {
    code: 'automatic_postings_by_rule',
    dates: 'period',
    columns: [
      text('label', 'Rule'),
      text('event', 'Event'),
      num('version', 'Version'),
      num('count', 'Entries posted'),
      money('amount', 'Amount'),
    ],
    sql: `
      SELECT COALESCE(r.name, 'Rule removed') AS label, j.event_type AS event, j.rule_version AS version,
             count(*)::int AS count, sum(j.total_debit_paise)::bigint AS amount
        FROM books.journals j LEFT JOIN books.posting_rules r ON r.id = j.posting_rule_id
       WHERE ${ORG('j')} AND j.status <> 'draft' AND j.posting_rule_id IS NOT NULL AND ${PERIOD('j.journal_date')}
       GROUP BY r.name, j.event_type, j.rule_version ORDER BY count DESC`,
    note: 'Entries made from OMS, WMS and Recon events, by the rule and version that made them.',
  },
  {
    code: 'audit_trail',
    dates: 'period',
    noTotal: true,
    columns: [
      text('label', 'What happened'),
      date('at', 'On'),
      text('who', 'By'),
      text('document', 'Entry or document'),
      text('detail', 'Detail'),
      money('amount', 'Amount'),
    ],
    sql: `
      SELECT * FROM (
        SELECT CASE WHEN j.reversal_of_id IS NOT NULL THEN 'Entry reversed' ELSE 'Entry posted' END AS label,
               'journal' AS _kind, j.id AS _id, (j.posted_at AT TIME ZONE 'Asia/Kolkata')::date::text AS at,
               COALESCE(j.posted_by, j.created_by) AS who, j.journal_no AS document,
               concat_ws(' · ', 'dated ' || to_char(j.journal_date, 'DD Mon YYYY'), CASE WHEN j.is_late_posting THEN 'late posting' END,
                         j.reversal_reason, initcap(replace(j.source_kind::text, '_', ' '))) AS detail,
               j.total_debit_paise::bigint AS amount, j.posted_at AS t
          FROM books.journals j
         WHERE ${ORG('j')} AND j.posted_at IS NOT NULL AND (j.posted_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
        UNION ALL
        SELECT 'Invoice voided', 'invoice', i.id, (i.voided_at AT TIME ZONE 'Asia/Kolkata')::date::text, i.voided_by, i.invoice_no,
               i.void_reason, i.total_paise::bigint, i.voided_at
          FROM books.invoices i WHERE ${ORG('i')} AND i.voided_at IS NOT NULL AND (i.voided_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
        UNION ALL
        SELECT 'Bill voided', 'bill', b.id, (b.voided_at AT TIME ZONE 'Asia/Kolkata')::date::text, b.voided_by, b.bill_no,
               b.void_reason, b.total_paise::bigint, b.voided_at
          FROM books.bills b WHERE ${ORG('b')} AND b.voided_at IS NOT NULL AND (b.voided_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
        UNION ALL
        SELECT 'Payment received voided', 'payment', p.id, (p.voided_at AT TIME ZONE 'Asia/Kolkata')::date::text, p.voided_by,
               p.payment_no, p.void_reason, p.amount_paise::bigint, p.voided_at
          FROM books.payments_received p WHERE ${ORG('p')} AND p.voided_at IS NOT NULL AND (p.voided_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
        UNION ALL
        SELECT 'Payment made voided', 'payment_made', p.id, (p.voided_at AT TIME ZONE 'Asia/Kolkata')::date::text, p.voided_by,
               p.payment_no, p.void_reason, p.amount_paise::bigint, p.voided_at
          FROM books.payments_made p WHERE ${ORG('p')} AND p.voided_at IS NOT NULL AND (p.voided_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
        UNION ALL
        SELECT 'Month ' || p.name || ': ' || replace(e.from_status::text, '_', ' ') || ' → ' || replace(e.to_status::text, '_', ' '), NULL, NULL, (e.at AT TIME ZONE 'Asia/Kolkata')::date::text, e.actor,
               NULL, e.reason, NULL, e.at
          FROM books.period_events e JOIN books.periods p ON p.id = e.period_id
         WHERE ${ORG('p')} AND (e.at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
      ) x ORDER BY t
      LIMIT $7`,
    note: 'Who posted, reversed or voided what, and who closed or reopened which month. Days are by when it was done, not the entry’s date.',
  },
  {
    code: 'fx_gain_loss',
    dates: 'period',
    columns: [
      text('label', 'Entry'),
      date('date', 'Date'),
      text('source', 'From'),
      text('description', 'Description'),
      money('gain', 'Gain'),
      money('loss', 'Loss'),
    ],
    sql: `
      SELECT j.journal_no AS label, 'journal' AS _kind, j.id AS _id, l.journal_date::text AS date,
             CASE j.source_kind WHEN 'fx' THEN 'Month-end revaluation' ELSE initcap(replace(j.source_kind::text, '_', ' ')) END AS source,
             COALESCE(l.description, j.narration) AS description,
             l.credit_base_paise::bigint AS gain, l.debit_base_paise::bigint AS loss
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.system_key = 'fx_gain_loss'
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')}
       ORDER BY l.journal_date, j.journal_no`,
    note: 'Realised gains and losses come from foreign payments; revaluation ones reverse on the 1st of the next month.',
  },
  // ------------------------------------------------------------------ GST and TDS
  {
    code: 'hsn_summary_sales',
    dates: 'period',
    columns: [
      text('label', 'HSN/SAC'),
      text('unit', 'Unit'),
      num('qty', 'Quantity'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('total', 'Total value'),
    ],
    sql: `
      WITH s AS (
        SELECT l.hsn_sac, l.unit, l.quantity AS qty, l.taxable_paise AS taxable, l.cgst_paise AS cgst, l.sgst_paise AS sgst,
               l.igst_paise AS igst, l.cess_paise AS cess, l.amount_paise AS total
          FROM books.invoice_lines l JOIN books.invoices i ON i.id = l.invoice_id
         WHERE ${ORG('i')} AND i.status = 'posted' AND ${PERIOD('i.invoice_date')}
        UNION ALL
        SELECT l.hsn_sac, l.unit, -l.quantity, -l.taxable_paise, -l.cgst_paise, -l.sgst_paise, -l.igst_paise, -l.cess_paise, -l.amount_paise
          FROM books.credit_note_lines l JOIN books.credit_notes n ON n.id = l.credit_note_id
         WHERE ${ORG('n')} AND n.status = 'posted' AND ${PERIOD('n.credit_note_date')})
      SELECT COALESCE(hsn_sac, '—') AS label, upper(COALESCE(unit, 'OTH')) AS unit, round(sum(qty))::bigint AS qty,
             sum(taxable)::bigint AS taxable, sum(cgst)::bigint AS cgst, sum(sgst)::bigint AS sgst,
             sum(igst)::bigint AS igst, sum(cess)::bigint AS cess, sum(total)::bigint AS total
        FROM s GROUP BY hsn_sac, upper(COALESCE(unit, 'OTH')) ORDER BY taxable DESC`,
    note: 'Invoices less credit notes, by HSN or SAC code and unit (GSTR-1 table 12).',
  },
  {
    code: 'hsn_summary_purchases',
    dates: 'period',
    columns: [
      text('label', 'HSN/SAC'),
      text('unit', 'Unit'),
      num('qty', 'Quantity'),
      money('taxable', 'Taxable value'),
      ...TAX_COLUMNS,
      money('itc', 'ITC claimed'),
    ],
    sql: `
      WITH s AS (
        SELECT l.hsn_sac, l.unit, l.quantity AS qty, l.taxable_paise AS taxable, l.cgst_paise AS cgst, l.sgst_paise AS sgst,
               l.igst_paise AS igst, l.cess_paise AS cess, l.itc_paise AS itc
          FROM books.bill_lines l JOIN books.bills b ON b.id = l.bill_id
         WHERE ${ORG('b')} AND b.status = 'posted' AND ${PERIOD('b.bill_date')}
        UNION ALL
        SELECT e.hsn_sac, NULL, 0, e.amount_paise, e.cgst_paise, e.sgst_paise, e.igst_paise, e.cess_paise, e.itc_paise
          FROM books.expenses e WHERE ${ORG('e')} AND e.status = 'posted' AND ${PERIOD('e.expense_date')})
      SELECT COALESCE(hsn_sac, '—') AS label, upper(COALESCE(unit, 'OTH')) AS unit, round(sum(qty))::bigint AS qty,
             sum(taxable)::bigint AS taxable, sum(cgst)::bigint AS cgst, sum(sgst)::bigint AS sgst,
             sum(igst)::bigint AS igst, sum(cess)::bigint AS cess, sum(itc)::bigint AS itc
        FROM s GROUP BY hsn_sac, upper(COALESCE(unit, 'OTH')) ORDER BY taxable DESC`,
    note: 'Bills and expenses by HSN or SAC code (useful for GSTR-9 table 18).',
  },
  {
    code: 'marketplace_tcs',
    dates: 'period',
    partyReport: 'account_transactions',
    columns: [
      text('label', 'Marketplace'),
      num('count', 'Entries'),
      money('tcs', 'GST TCS credited'),
    ],
    sql: `
      SELECT COALESCE(${PARTY('l.party_id')}, 'Not named') AS label, count(*)::int AS count,
             sum(l.debit_base_paise - l.credit_base_paise)::bigint AS tcs
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.system_key = 'tcs_receivable_gst'
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')}
       GROUP BY l.party_id ORDER BY tcs DESC`,
    note: 'GST TCS the marketplaces collected from your settlements (section 52). Compare with each marketplace’s GSTR-8, which shows on the GST portal; Books cannot read GSTR-8 yet.',
  },
  {
    code: 'tds_deduction_register',
    dates: 'period',
    columns: [
      text('label', 'Deductee'),
      text('pan', 'PAN'),
      text('section', 'Section'),
      date('date', 'Date'),
      money('base', 'Amount paid or credited'),
      text('rate', 'Rate'),
      money('tds', 'TDS'),
      text('challan', 'Paid by challan'),
    ],
    sql: `
      SELECT d.deductee_name AS label, d.party_id AS _party, d.pan, d.section, d.txn_date::text AS date,
             d.base_paise::bigint AS base, to_char(d.rate_bp / 100.0, 'FM990.00') || '%' AS rate, d.tds_paise::bigint AS tds,
             COALESCE((SELECT c.challan_serial || ' · ' || to_char(c.challan_date, 'DD Mon YYYY') FROM books.tds_challans c WHERE c.id = d.challan_id), 'Not yet paid') AS challan
        FROM books.tds_deductions d
       WHERE ${ORG('d')} AND d.status <> 'reversed' AND ${PERIOD('d.txn_date')} AND ${PARTY_FILTER('d.party_id')}
       ORDER BY d.section, d.txn_date`,
  },
  // ------------------------------------------------------------------ inventory (values from WMS)
  {
    code: 'inventory_valuation',
    dates: 'as_of',
    columns: [
      text('label', 'Stock account'),
      text('warehouse', 'Warehouse'),
      money('value', 'Value'),
    ],
    sql: `
      SELECT a.name AS label, a.id AS _account, COALESCE(l.dimensions->>'warehouse', 'Not named') AS warehouse,
             sum(l.debit_base_paise - l.credit_base_paise)::bigint AS value
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.account_type = 'stock'
       WHERE ${ORG('l')} AND l.journal_date <= $4
       GROUP BY a.id, a.name, l.dimensions->>'warehouse'
      HAVING sum(l.debit_base_paise - l.credit_base_paise) <> 0
       ORDER BY a.name, warehouse`,
    note: 'Stock value by warehouse as Books holds it, from WMS cost (FIFO). WMS owns the item-level valuation; the total should equal its valuation report (see Control Account Tie-outs).',
  },
  {
    code: 'cogs_by_warehouse',
    dates: 'period',
    columns: [
      text('label', 'Warehouse'),
      money('cogs', 'Cost of goods sold'),
      money('returns', 'Returned to stock'),
      money('net', 'Net'),
    ],
    sql: `
      SELECT COALESCE(l.dimensions->>'warehouse', 'Not named') AS label,
             sum(l.debit_base_paise)::bigint AS cogs, sum(l.credit_base_paise)::bigint AS returns,
             sum(l.debit_base_paise - l.credit_base_paise)::bigint AS net
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.system_key = 'cogs'
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')}
       GROUP BY 1 ORDER BY net DESC`,
    note: 'COGS by channel and SKU needs WMS and OMS events to carry the channel and SKU on each cost line (question for the WMS team).',
  },
  {
    code: 'stock_adjustments',
    dates: 'period',
    columns: [
      text('label', 'Entry'),
      date('date', 'Date'),
      text('account', 'Kind'),
      text('warehouse', 'Warehouse'),
      text('description', 'Description'),
      money('amount', 'Loss (gain negative)'),
    ],
    sql: `
      SELECT j.journal_no AS label, 'journal' AS _kind, j.id AS _id, l.journal_date::text AS date, a.name AS account,
             COALESCE(l.dimensions->>'warehouse', '—') AS warehouse, COALESCE(l.description, j.narration) AS description,
             (l.debit_base_paise - l.credit_base_paise)::bigint AS amount
        FROM books.journal_lines l
        JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        JOIN books.accounts a ON a.id = l.account_id AND a.system_key IN ('inventory_shrinkage', 'damage_expense')
       WHERE ${ORG('l')} AND ${PERIOD('l.journal_date')}
       ORDER BY l.journal_date`,
  },
];

export const REGISTER_CODES = new Set(REGISTERS.map((r) => r.code));
export const registerOf = (code: string) => REGISTERS.find((r) => r.code === code);
