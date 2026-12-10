import { ReactNode } from 'react';
import { formatInr } from '../../../shared/format';
import { formatPercent, STATE_NAMES } from '../../tax/taxLabels';
import { PURCHASE_TREATMENT_LABELS } from '../purchaseForm';
import { PurchaseDocument, PurchaseLine } from '../purchaseTypes';

/** Read-only lines of a purchase document; `extra` adds columns (e.g. received / billed). */
export function PurchaseLinesView<L extends PurchaseLine>({
  lines,
  extra,
}: {
  lines: L[];
  extra?: { heads: string[]; cells: (line: L) => ReactNode[] };
}): JSX.Element {
  return (
    <section className="card flush">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Item and description</th>
            <th>HSN/SAC</th>
            <th className="num">Qty</th>
            {extra?.heads.map((h) => (
              <th key={h} className="num">
                {h}
              </th>
            ))}
            <th className="num">Rate</th>
            <th className="num">Taxable</th>
            <th className="num">GST</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>{l.lineNo}</td>
              <td>
                {l.description}
                {l.itcBlocked && <div className="muted small">ITC blocked: GST added to cost</div>}
              </td>
              <td>{l.hsnSac ?? ''}</td>
              <td className="num">
                {l.quantity} {l.unit ?? ''}
              </td>
              {extra?.cells(l).map((c, i) => (
                <td key={i} className="num">
                  {c}
                </td>
              ))}
              <td className="num">{formatInr(l.unitPricePaise)}</td>
              <td className="num">{formatInr(l.taxablePaise)}</td>
              <td className="num">
                {formatInr(l.cgstPaise + l.sgstPaise + l.igstPaise + l.cessPaise)}
                <div className="muted small">{l.rateBp ? formatPercent(l.rateBp) : l.taxCode}</div>
              </td>
              <td className="num">{formatInr(l.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Tax facts of a purchase document (treatment, vendor GSTIN, place of supply, reverse charge). */
export function PurchaseTaxFacts({ doc }: { doc: PurchaseDocument }): JSX.Element {
  return (
    <>
      <dt>Treatment</dt>
      <dd>{PURCHASE_TREATMENT_LABELS[doc.gstTreatment] ?? doc.gstTreatment}</dd>
      <dt>Vendor GSTIN</dt>
      <dd>{doc.vendorGstin ?? '—'}</dd>
      <dt>Place of supply</dt>
      <dd>
        {doc.placeOfSupply} · {STATE_NAMES[doc.placeOfSupply] ?? ''}
      </dd>
      <dt>Reverse charge</dt>
      <dd>{doc.reverseCharge ? 'Yes: we pay the GST and take the credit' : 'No'}</dd>
    </>
  );
}

/** Totals box of a purchase document; `children` add rows after the total. */
export function PurchaseTotals({
  doc,
  label,
  children,
}: {
  doc: PurchaseDocument;
  label: string;
  children?: ReactNode;
}): JSX.Element {
  const discount = doc.discountPaise + doc.overallDiscountPaise;
  return (
    <section className="card totals" aria-label={label}>
      <dl>
        <dt>Sub total</dt>
        <dd>{formatInr(doc.subtotalPaise)}</dd>
        {discount > 0 && (
          <>
            <dt>Discount</dt>
            <dd>−{formatInr(discount)}</dd>
          </>
        )}
        <dt>Taxable value</dt>
        <dd>{formatInr(doc.taxablePaise)}</dd>
        {doc.cgstPaise > 0 && (
          <>
            <dt>CGST</dt>
            <dd>{formatInr(doc.cgstPaise)}</dd>
            <dt>SGST</dt>
            <dd>{formatInr(doc.sgstPaise)}</dd>
          </>
        )}
        {doc.igstPaise > 0 && (
          <>
            <dt>IGST</dt>
            <dd>{formatInr(doc.igstPaise)}</dd>
          </>
        )}
        {doc.cessPaise > 0 && (
          <>
            <dt>Cess</dt>
            <dd>{formatInr(doc.cessPaise)}</dd>
          </>
        )}
        {doc.roundOffPaise !== 0 && (
          <>
            <dt>Round off</dt>
            <dd>{formatInr(doc.roundOffPaise)}</dd>
          </>
        )}
        <dt className="grand">Total</dt>
        <dd className="grand">{formatInr(doc.totalPaise)}</dd>
        {children}
      </dl>
      {doc.reverseCharge && (
        <p className="muted small">
          Reverse charge: the GST above is paid by us to the government, not to the vendor.
        </p>
      )}
    </section>
  );
}
