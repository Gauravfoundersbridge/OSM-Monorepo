import '../ndr/ndr.css';
import '../returns/returns.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { StatusTabs } from '../returns/ui';
import { downloadInvoicePdf, listInvoices } from './api';
import { TaxSplit } from './InvoiceParts';
import {
  EINVOICE_LABELS,
  INVOICE_STATUS_LABELS,
  Invoice,
  InvoiceListQuery,
  InvoiceStatus,
  invoiceStatusTone,
} from './types';

type Tab = InvoiceStatus | 'all';
const TABS: Tab[] = ['issued', 'draft', 'cancelled', 'all'];
const TAB_LABELS: Record<Tab, string> = { ...INVOICE_STATUS_LABELS, all: 'All' };
const FILTER_KEYS = ['q', 'from', 'to'] as const;

/** Invoices (§6.6): every GST invoice issued at dispatch or confirmation, with its PDF. */
export function InvoicesListPage(): JSX.Element {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : 'issued';
  const query: InvoiceListQuery = useMemo(
    () => ({
      status: tab === 'all' ? undefined : tab,
      q: params.get('q') || undefined,
      from: params.get('from') || undefined,
      to: params.get('to') || undefined,
      limit: 50,
    }),
    [params, tab],
  );

  const [rows, setRows] = useState<Invoice[] | null>(null);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [search, setSearch] = useState(params.get('q') ?? '');

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback((cursor?: string) => listInvoices({ ...query, cursor }), [query]);

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    load()
      .then((page) => {
        if (!active) return;
        setRows(page.items);
        setTotal(page.total);
        setNextCursor(page.nextCursor);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRows([]);
        setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
  }, [load]);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await load(nextCursor);
      setRows((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function pdf(invoice: Invoice) {
    setErrors([]);
    try {
      await downloadInvoicePdf(invoice);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Invoices</h1>
          <p>
            GST invoices issued for orders, numbered from a gapless series per GSTIN. Issued
            invoices cannot be changed; a cancellation after invoicing is a credit note in Books.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/settings/invoicing">
            Invoice settings
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="card">
        <StatusTabs
          label="Invoice status"
          tabs={TABS}
          labels={TAB_LABELS}
          active={tab}
          counts={total !== undefined ? { [tab]: total } : {}}
          onChange={(t) => update({ tab: t === 'issued' ? '' : t })}
        />

        <div className="filters">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: search.trim() });
            }}
          >
            <input
              type="search"
              aria-label="Search invoice or order number"
              placeholder="Search invoice or order number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <label className="inline">
            From{' '}
            <input
              type="date"
              aria-label="Invoice date from"
              value={params.get('from') ?? ''}
              onChange={(e) => update({ from: e.target.value })}
            />
          </label>
          <label className="inline">
            To{' '}
            <input
              type="date"
              aria-label="Invoice date to"
              value={params.get('to') ?? ''}
              onChange={(e) => update({ to: e.target.value })}
            />
          </label>
          {FILTER_KEYS.some((k) => params.get(k)) && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setSearch('');
                update(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])));
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && errors.length === 0 && (
          <div className="empty">
            <strong>No invoices here</strong>
            Invoices are issued when a shipment is created (or at confirmation for prepaid orders,
            if set in invoice settings).
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table clickable" aria-label="Invoices">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Order</th>
                  <th>GSTIN</th>
                  <th>Place of supply</th>
                  <th>Type</th>
                  <th className="num">Taxable</th>
                  <th>Tax</th>
                  <th className="num">Total</th>
                  <th>E-invoice</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('a, button')) return;
                      navigate(`/orders/invoices/${inv.id}`);
                    }}
                  >
                    <td>
                      <Link className="op-order" to={`/orders/invoices/${inv.id}`}>
                        {inv.invoiceNo}
                      </Link>
                    </td>
                    <td>{formatDate(inv.invoiceDate)}</td>
                    <td>
                      <Link to={`/orders/${inv.orderId}`}>{inv.orderNo}</Link>
                    </td>
                    <td className="mono">{inv.gstin}</td>
                    <td>{inv.placeOfSupplyState}</td>
                    <td>
                      {inv.supplyType === 'intra' ? 'Intra' : 'Inter'} · {inv.isB2b ? 'B2B' : 'B2C'}
                    </td>
                    <td className="num">{formatPaise(inv.taxablePaise)}</td>
                    <td className="cell-sub">
                      <TaxSplit invoice={inv} />
                    </td>
                    <td className="num amount">{formatPaise(inv.totalPaise)}</td>
                    <td>{EINVOICE_LABELS[inv.einvoiceStatus] ?? inv.einvoiceStatus}</td>
                    <td>
                      <span className={`spill ${invoiceStatusTone(inv.status)}`}>
                        {INVOICE_STATUS_LABELS[inv.status] ?? inv.status}
                      </span>
                    </td>
                    <td>
                      <button type="button" className="ghost small" onClick={() => void pdf(inv)}>
                        PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextCursor && (
          <div className="toolbar">
            <button type="button" onClick={() => void loadMore()}>
              Load more
            </button>
          </div>
        )}
      </section>
    </>
  );
}
