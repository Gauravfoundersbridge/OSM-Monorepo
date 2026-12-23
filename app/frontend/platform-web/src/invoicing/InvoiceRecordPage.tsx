import '../returns/returns.css';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { KV } from '../returns/ui';
import { downloadInvoicePdf, getInvoice } from './api';
import {
  EINVOICE_LABELS,
  INVOICE_STATUS_LABELS,
  InvoiceDetail,
  invoiceStatusTone,
  supplyLabel,
} from './types';

/** Invoice record (§5.2 Invoices, §9 `invoices` + `invoice_lines`): header, HSN lines, totals, PDF. */
export function InvoiceRecordPage(): JSX.Element {
  const { id = '' } = useParams();
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setErrors([]);
    getInvoice(id)
      .then((inv) => active && setInvoice(inv))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [id]);

  async function pdf() {
    if (!invoice) return;
    setErrors([]);
    try {
      await downloadInvoicePdf(invoice);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const intra = invoice?.supplyType === 'intra';

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Link to="/orders/invoices">Invoices</Link>
          </span>
          <h1>{invoice ? invoice.invoiceNo : 'Invoice'}</h1>
          {invoice && (
            <p>
              <span className={`spill ${invoiceStatusTone(invoice.status)}`}>
                {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
              </span>{' '}
              {formatDate(invoice.invoiceDate)} · order{' '}
              <Link to={`/orders/${invoice.orderId}`}>{invoice.orderNo}</Link>
            </p>
          )}
        </div>
        <div className="actions">
          <button type="button" className="primary" disabled={!invoice} onClick={() => void pdf()}>
            Download PDF
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!invoice && errors.length === 0 && <p className="muted">Loading…</p>}
      {invoice && (
        <>
          <section className="card">
            <dl className="kv-grid">
              <KV label="Seller GSTIN">
                <span className="mono">{invoice.gstin}</span>
              </KV>
              <KV label="Place of supply">{invoice.placeOfSupplyState}</KV>
              <KV label="Supply">{supplyLabel(invoice)}</KV>
              <KV label="Buyer GSTIN">
                {invoice.buyerGstin ? <span className="mono">{invoice.buyerGstin}</span> : '—'}
              </KV>
              <KV label="E-invoice">
                {EINVOICE_LABELS[invoice.einvoiceStatus] ?? invoice.einvoiceStatus}
              </KV>
              <KV label="E-way bill">{invoice.ewayBillNo ?? '—'}</KV>
            </dl>
          </section>

          <section className="card row-gap">
            <div className="card-head">
              <h2>Lines</h2>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>SKU</th>
                    <th>Description</th>
                    <th>HSN</th>
                    <th className="num">Qty</th>
                    <th className="num">Unit price</th>
                    <th className="num">Discount</th>
                    <th className="num">Taxable</th>
                    <th className="num">Rate</th>
                    {intra ? (
                      <>
                        <th className="num">CGST</th>
                        <th className="num">SGST</th>
                      </>
                    ) : (
                      <th className="num">IGST</th>
                    )}
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lines.map((line) => (
                    <tr key={line.lineNo}>
                      <td>{line.lineNo}</td>
                      <td className="mono">{line.sku}</td>
                      <td>{line.title}</td>
                      <td className="mono">{line.hsnCode ?? '—'}</td>
                      <td className="num">{line.qty}</td>
                      <td className="num">{formatPaise(line.unitPricePaise)}</td>
                      <td className="num">{formatPaise(line.discountPaise)}</td>
                      <td className="num">{formatPaise(line.taxablePaise)}</td>
                      <td className="num">{Number(line.taxRate)}%</td>
                      {intra ? (
                        <>
                          <td className="num">{formatPaise(line.cgstPaise)}</td>
                          <td className="num">{formatPaise(line.sgstPaise)}</td>
                        </>
                      ) : (
                        <td className="num">{formatPaise(line.igstPaise)}</td>
                      )}
                      <td className="num">{formatPaise(line.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overview-grid">
              <div className="totals">
                <div>
                  <span>Subtotal</span>
                  <span>{formatPaise(invoice.subtotalPaise)}</span>
                </div>
                <div>
                  <span>Discount</span>
                  <span>−{formatPaise(invoice.discountPaise)}</span>
                </div>
                <div>
                  <span>Taxable value</span>
                  <span>{formatPaise(invoice.taxablePaise)}</span>
                </div>
                {intra ? (
                  <>
                    <div>
                      <span>CGST</span>
                      <span>{formatPaise(invoice.cgstPaise)}</span>
                    </div>
                    <div>
                      <span>SGST</span>
                      <span>{formatPaise(invoice.sgstPaise)}</span>
                    </div>
                  </>
                ) : (
                  <div>
                    <span>IGST</span>
                    <span>{formatPaise(invoice.igstPaise)}</span>
                  </div>
                )}
                {invoice.cessPaise > 0 && (
                  <div>
                    <span>Cess</span>
                    <span>{formatPaise(invoice.cessPaise)}</span>
                  </div>
                )}
                <div className="muted">
                  <span>Round off</span>
                  <span>{formatPaise(invoice.roundOffPaise)}</span>
                </div>
                <div className="grand">
                  <span>Total</span>
                  <span>{formatPaise(invoice.totalPaise)}</span>
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
