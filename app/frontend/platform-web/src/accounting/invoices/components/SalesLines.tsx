import { ReactNode } from 'react';
import { formatInr } from '../../../shared/format';
import { Item } from '../../contacts/contactTypes';
import { GstComputation, TaxRate } from '../../tax/taxTypes';
import { blankRow, InvoiceRow, rowWithItem } from '../invoiceForm';

/** Rows that count (the GST preview lines follow them in order). */
const filled = (r: InvoiceRow) => !!(r.itemId || r.description.trim() || r.price.trim());

/** The items grid of a sales document (invoice, credit note) with the live taxable amount. */
export function SalesLinesTable({
  rows,
  items,
  rates,
  gst,
  onRows,
}: {
  rows: InvoiceRow[];
  items: Item[];
  rates: TaxRate[];
  gst: GstComputation | null;
  onRows: (change: (rows: InvoiceRow[]) => InvoiceRow[]) => void;
}): JSX.Element {
  const setRow = (key: number, change: Partial<InvoiceRow>) =>
    onRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const chooseItem = (key: number, itemId: string) =>
    onRows((all) =>
      all.map((r) =>
        r.key === key
          ? rowWithItem(
              r,
              items.find((i) => i.id === itemId),
            )
          : r,
      ),
    );
  const filledKeys = rows.filter(filled).map((r) => r.key);

  return (
    <section className="card flush">
      <table className="lines invoice-lines">
        <thead>
          <tr>
            <th>Item</th>
            <th>Description</th>
            <th>HSN/SAC</th>
            <th className="num">Qty</th>
            <th className="num">Rate ₹</th>
            <th className="num">Discount ₹</th>
            <th>Tax</th>
            <th className="num">Amount</th>
            <th aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const at = filledKeys.indexOf(row.key);
            const result = at >= 0 ? gst?.lines[at] : undefined;
            return (
              <tr key={row.key}>
                <td>
                  <select
                    aria-label={`Item for line ${i + 1}`}
                    value={row.itemId}
                    onChange={(e) => chooseItem(row.key, e.target.value)}
                  >
                    <option value="">Custom line</option>
                    {items
                      .filter((it) => it.isActive !== false || it.id === row.itemId)
                      .map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name}
                        </option>
                      ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`Description for line ${i + 1}`}
                    value={row.description}
                    onChange={(e) => setRow(row.key, { description: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`HSN for line ${i + 1}`}
                    className="code"
                    maxLength={8}
                    value={row.hsnSac}
                    onChange={(e) => setRow(row.key, { hsnSac: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Quantity for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Rate for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.price}
                    onChange={(e) => setRow(row.key, { price: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Discount for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.discount}
                    onChange={(e) => setRow(row.key, { discount: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Tax for line ${i + 1}`}
                    value={row.taxCode}
                    onChange={(e) => setRow(row.key, { taxCode: e.target.value })}
                  >
                    <option value="">Select</option>
                    {rates.map((r) => (
                      <option key={r.id} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="num">{result ? formatInr(result.taxablePaise) : ''}</td>
                <td>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => onRows((all) => all.filter((r) => r.key !== row.key))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="pad">
        <button type="button" onClick={() => onRows((all) => [...all, blankRow()])}>
          + Add line
        </button>
      </div>
    </section>
  );
}

/** Totals box with the live GST from the service; `children` go above (e.g. overall discount). */
export function SalesTotals({
  gst,
  label,
  children,
  emptyText = 'Choose a customer and fill a line to see the tax and total.',
}: {
  gst: GstComputation | null;
  label: string;
  children?: ReactNode;
  emptyText?: string;
}): JSX.Element {
  return (
    <section className="card totals" aria-label={label}>
      {children}
      {gst ? (
        <dl>
          <dt>Taxable value</dt>
          <dd>{formatInr(gst.totals.taxablePaise)}</dd>
          {gst.totals.cgstPaise > 0 && (
            <>
              <dt>CGST</dt>
              <dd>{formatInr(gst.totals.cgstPaise)}</dd>
              <dt>SGST</dt>
              <dd>{formatInr(gst.totals.sgstPaise)}</dd>
            </>
          )}
          {gst.totals.igstPaise > 0 && (
            <>
              <dt>IGST</dt>
              <dd>{formatInr(gst.totals.igstPaise)}</dd>
            </>
          )}
          {gst.totals.cessPaise > 0 && (
            <>
              <dt>Cess</dt>
              <dd>{formatInr(gst.totals.cessPaise)}</dd>
            </>
          )}
          {gst.totals.roundOffPaise !== 0 && (
            <>
              <dt>Round off</dt>
              <dd>{formatInr(gst.totals.roundOffPaise)}</dd>
            </>
          )}
          <dt className="grand">Total</dt>
          <dd className="grand">{formatInr(gst.totals.totalPaise)}</dd>
        </dl>
      ) : (
        <p className="muted small">{emptyText}</p>
      )}
      {gst && gst.issues.length > 0 && (
        <ul className="small">
          {gst.issues.map((issue, i) => (
            <li key={i} className={issue.level === 'error' ? 'danger' : 'muted'}>
              {issue.line ? `Line ${issue.line}: ` : ''}
              {issue.message}
            </li>
          ))}
        </ul>
      )}
      {gst?.zeroRated && <p className="muted small">Zero-rated under LUT: no GST charged.</p>}
      {gst?.einvoiceRequired && (
        <p className="muted small">E-invoice (IRN) needed for this document.</p>
      )}
    </section>
  );
}
