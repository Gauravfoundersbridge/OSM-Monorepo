import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isNotFound } from '../orders/api';
import { formatDate } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { OrderStatus } from '../orders/types';
import { downloadInvoicePdf, issueOrderInvoice, listOrderInvoices } from './api';
import { TaxSplit } from './InvoiceParts';
import {
  EINVOICE_LABELS,
  INVOICE_STATUS_LABELS,
  Invoice,
  invoiceStatusTone,
  supplyLabel,
} from './types';

/** Orders that can be invoiced by hand: confirmed and not cancelled (the backend has the final say). */
const INVOICEABLE: OrderStatus[] = [
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
  'shipped',
  'delivered',
  'completed',
];

/** Order record → Invoices (§5.2): invoices for this order, issue now, PDF. */
export function OrderInvoicesTab({
  orderId,
  status,
  reloadKey,
  onChanged,
}: {
  orderId: string;
  status: OrderStatus;
  reloadKey: number;
  onChanged: () => void;
}): JSX.Element {
  const [rows, setRows] = useState<Invoice[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    listOrderInvoices(orderId)
      .then((list) => active && setRows(list))
      .catch((error: unknown) => {
        if (!active) return;
        setRows([]);
        if (!isNotFound(error)) setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
  }, [orderId, reloadKey]);

  async function issue() {
    setBusy(true);
    setErrors([]);
    try {
      const invoice = await issueOrderInvoice(orderId);
      setRows((current) => [invoice, ...(current ?? []).filter((r) => r.id !== invoice.id)]);
      onChanged();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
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

  const hasIssued = rows?.some((r) => r.status === 'issued') ?? false;
  const canIssue = INVOICEABLE.includes(status) && !hasIssued;

  return (
    <>
      <div className="card-head">
        <h2>Invoices</h2>
        <button
          type="button"
          className="primary"
          disabled={!canIssue || busy}
          title={
            hasIssued
              ? 'This order already has an issued invoice'
              : canIssue
                ? undefined
                : 'Orders are invoiced once confirmed'
          }
          onClick={() => void issue()}
        >
          {busy ? 'Issuing…' : 'Issue invoice'}
        </button>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="faint">
          No invoice yet. It is issued automatically when the shipment is created (or at
          confirmation for prepaid orders, per invoice settings), or you can issue it now.
        </p>
      )}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Date</th>
                <th>GSTIN</th>
                <th>Supply</th>
                <th>Tax</th>
                <th className="num">Total</th>
                <th>E-invoice</th>
                <th>E-way bill</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((inv) => (
                <tr key={inv.id}>
                  <td>
                    <Link to={`/orders/invoices/${inv.id}`}>{inv.invoiceNo}</Link>
                  </td>
                  <td>{formatDate(inv.invoiceDate)}</td>
                  <td className="mono">{inv.gstin}</td>
                  <td>
                    {supplyLabel(inv)}
                    <div className="cell-sub">{inv.placeOfSupplyState}</div>
                  </td>
                  <td className="cell-sub">
                    <TaxSplit invoice={inv} />
                  </td>
                  <td className="num">{formatPaise(inv.totalPaise)}</td>
                  <td>{EINVOICE_LABELS[inv.einvoiceStatus] ?? inv.einvoiceStatus}</td>
                  <td>{inv.ewayBillNo ?? '—'}</td>
                  <td>
                    <span className={`spill ${invoiceStatusTone(inv.status)}`}>
                      {INVOICE_STATUS_LABELS[inv.status] ?? inv.status}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="ghost small" onClick={() => void pdf(inv)}>
                      Download PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
