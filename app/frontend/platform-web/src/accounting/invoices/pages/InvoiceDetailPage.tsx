import { formatFc, shortRate } from '../../fx/fxForm';
import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { addressLine } from '../../contacts/contactForm';
import { Address } from '../../contacts/contactTypes';
import {
  formatPercent,
  GSTR1_TABLE_LABELS,
  STATE_NAMES,
  TREATMENT_LABELS,
} from '../../tax/taxLabels';
import { STATUS_LABELS, STATUS_TONES } from '../invoiceForm';
import {
  cloneInvoice,
  deleteInvoice,
  getInvoice,
  markInvoiceSent,
  postInvoice,
  voidInvoice,
} from '../invoicesApi';
import { InvoiceView } from '../invoiceTypes';
import { useEntity } from '../../entityContext';
import { EInvoiceStatus } from '../../gst/components/EInvoiceStatus';
import { ApplicationsTable, ReasonModal } from '../../receivables/components/ReceivableParts';
import { customerCredits, writeOffInvoice } from '../../receivables/receivablesApi';
import { DocumentButtons } from '../../documents/components/DocumentButtons';
import { RemindersCard } from '../../documents/components/RemindersCard';
import { SentMessages } from '../../documents/components/SentMessages';

/** One invoice (Zoho invoice view): header, bill/ship to, lines, tax breakup, actions. */
const COLLECTED_VIA: Record<'prepaid' | 'cod' | 'marketplace', string> = {
  prepaid: 'Payment gateway (prepaid order)',
  cod: 'COD courier (cash on delivery)',
  marketplace: 'Marketplace',
};

export function InvoiceDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const data = useAsync(() => getInvoice(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [writingOff, setWritingOff] = useState(false);
  const [sent, setSent] = useState(0);
  const { entity } = useEntity();
  const open = data.data?.status === 'posted' && data.data.balancePaise > 0;
  const credits = useAsync(
    async () => (open ? customerCredits(entity.id, data.data!.customerId) : null),
    `${entity.id}|${data.data?.customerId}|${open}|credits`,
  );

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const inv = data.data;
  const overLimit = errors.some((e) => e.includes('invoice.credit_limit'));

  async function act(work: () => Promise<InvoiceView | void>, after?: (v: InvoiceView) => void) {
    setErrors([]);
    setBusy(true);
    try {
      const result = await work();
      if (result) {
        if (after) after(result);
        else data.setData(result);
      }
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const address = (title: string, a: Address | null) => (
    <div>
      <h3>{title}</h3>
      {a ? (
        <>
          {a.attention && <div>{a.attention}</div>}
          <div>{addressLine(a, a.stateCode ? STATE_NAMES[a.stateCode] : undefined)}</div>
        </>
      ) : (
        <span className="muted">Not given</span>
      )}
    </div>
  );

  const draft = inv.status === 'draft';
  const posted = inv.status === 'posted';
  return (
    <>
      <PageHeader
        title={
          <>
            {inv.invoiceNo ?? 'Draft invoice'}{' '}
            <Badge tone={STATUS_TONES[inv.displayStatus]}>{STATUS_LABELS[inv.displayStatus]}</Badge>{' '}
            {inv.sentAt && <Badge tone="info">Sent</Badge>}
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/customers/${inv.customerId}`}>{inv.customerName}</Link> ·{' '}
            {formatDate(inv.invoiceDate)} · due {formatDate(inv.dueDate)}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/invoices">
              Back
            </Link>
            <DocumentButtons
              resource="invoices"
              id={inv.id}
              label={inv.invoiceNo ?? 'invoice'}
              sendAs={inv.status === 'posted' ? 'invoice' : undefined}
              onErrors={setErrors}
              onSent={() => {
                setSent((n) => n + 1);
                data.reload();
              }}
            />
            {draft && (
              <>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => setDeleting(true)}
                >
                  Delete
                </button>
                <Link className="button" to={`/accounting/invoices/${inv.id}/edit`}>
                  Edit
                </Link>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => act(() => postInvoice(inv.id))}
                >
                  Post
                </button>
              </>
            )}
            {posted && inv.balancePaise > 0 && (
              <Link
                className="button primary"
                to={`/accounting/payments-received/new?customerId=${inv.customerId}&invoiceId=${inv.id}`}
              >
                Record payment
              </Link>
            )}
            {posted && (
              <Link className="button" to={`/accounting/credit-notes/new?invoiceId=${inv.id}`}>
                Create credit note
              </Link>
            )}
            {posted && inv.balancePaise > 0 && (
              <button type="button" disabled={busy} onClick={() => setWritingOff(true)}>
                Write off
              </button>
            )}
            {posted && !inv.sentAt && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => markInvoiceSent(inv.id))}
              >
                Mark as sent
              </button>
            )}
            {posted && inv.balancePaise === inv.totalPaise && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setVoiding(true)}
              >
                Void
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                act(
                  () => cloneInvoice(inv.id),
                  (v) => navigate(`/accounting/invoices/${v.id}/edit`),
                )
              }
            >
              Clone
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      {draft && overLimit && (
        <p className="notice warning">
          Posting goes above this customer&apos;s credit limit.{' '}
          <button
            type="button"
            disabled={busy}
            onClick={() => act(() => postInvoice(inv.id, true))}
          >
            Post anyway
          </button>
        </p>
      )}
      {inv.status === 'void' && (
        <p className="notice warning">
          Voided on {formatDate(inv.voidedAt?.slice(0, 10))}: {inv.voidReason}. Its journal was
          reversed.
        </p>
      )}
      {draft && (
        <p className="notice">
          Draft: no number and no accounting entry yet. Post it to give it its number and book the
          sale.
        </p>
      )}

      {credits.data && credits.data.totalPaise > 0 && (
        <p className="notice">
          {inv.customerName} has {formatInr(credits.data.totalPaise)} of unused credit:{' '}
          {credits.data.payments.map((p) => (
            <span key={p.id}>
              <Link to={`/accounting/payments-received/${p.id}`}>{p.paymentNo}</Link> (
              {formatInr(p.unappliedPaise)}){' '}
            </span>
          ))}
          {credits.data.creditNotes.map((c) => (
            <span key={c.id}>
              <Link to={`/accounting/credit-notes/${c.id}`}>{c.creditNoteNo}</Link> (
              {formatInr(c.balancePaise)}){' '}
            </span>
          ))}
          — open one and choose <strong>Apply to invoices</strong>.
        </p>
      )}

      <section className="card">
        <div className="grid">
          {address('Bill to', inv.billingAddress)}
          {address('Ship to', inv.shippingAddress)}
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <dt>Treatment</dt>
              <dd>{TREATMENT_LABELS[inv.gstTreatment]}</dd>
              <dt>Customer GSTIN</dt>
              <dd>{inv.customerGstin ?? '—'}</dd>
              <dt>Place of supply</dt>
              <dd>
                {inv.placeOfSupply} · {STATE_NAMES[inv.placeOfSupply] ?? ''}
              </dd>
              {inv.gstr1Table && (
                <>
                  <dt>GSTR-1</dt>
                  <dd>{GSTR1_TABLE_LABELS[inv.gstr1Table] ?? inv.gstr1Table}</dd>
                </>
              )}
            </dl>
          </div>
          <div className="details">
            <h3>Details</h3>
            <dl>
              {inv.currency && inv.currency !== 'INR' && (
                <>
                  <dt>Currency</dt>
                  <dd>
                    {formatFc(inv.currency, inv.fcTotalPaise)} at ₹{shortRate(inv.exchangeRate)} per{' '}
                    {inv.currency}
                    {inv.status === 'posted' && (
                      <div className="small muted">
                        Still owed {formatFc(inv.currency, inv.fcBalancePaise)}
                      </div>
                    )}
                  </dd>
                </>
              )}
              {inv.collectedVia && (
                <>
                  <dt>Collected via</dt>
                  <dd>
                    {COLLECTED_VIA[inv.collectedVia]}
                    <div className="small muted">
                      OMS order {inv.orderRef}: the channel pays, so nothing is due on this invoice
                    </div>
                  </dd>
                </>
              )}
              {inv.source === 'opening' && (
                <>
                  <dt>Opening balance</dt>
                  <dd>Brought forward from before Books (Accountant › Opening Balances)</dd>
                </>
              )}
              <dt>Reference</dt>
              <dd>{inv.referenceNo ?? '—'}</dd>
              <dt>Terms</dt>
              <dd>{inv.paymentTermsDays ? `Net ${inv.paymentTermsDays}` : 'Due on receipt'}</dd>
              {inv.sourceDocumentId && SOURCE_PATHS[inv.source] && (
                <>
                  <dt>Made from</dt>
                  <dd>
                    <Link to={`${SOURCE_PATHS[inv.source]![0]}/${inv.sourceDocumentId}`}>
                      {SOURCE_PATHS[inv.source]![1]}
                    </Link>
                  </dd>
                </>
              )}
              {inv.recurringProfileId && (
                <>
                  <dt>Made by</dt>
                  <dd>
                    <Link to={`/accounting/recurring-invoices/${inv.recurringProfileId}`}>
                      Recurring invoice
                    </Link>
                  </dd>
                </>
              )}
              {inv.journalId && (
                <>
                  <dt>Journal</dt>
                  <dd>
                    <Link to={`/accounting/journals/${inv.journalId}`}>{inv.journalNo}</Link>
                  </dd>
                </>
              )}
              {inv.einvoiceRequired && (
                <>
                  <dt>E-invoice</dt>
                  <dd>
                    {inv.status === 'posted' ? (
                      <EInvoiceStatus kind="invoice" id={inv.id} date={inv.invoiceDate} />
                    ) : (
                      'IRN needed once posted'
                    )}
                  </dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </section>

      <section className="card flush">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Item and description</th>
              <th>HSN/SAC</th>
              <th className="num">Qty</th>
              <th className="num">Rate</th>
              <th className="num">Discount</th>
              <th className="num">Taxable</th>
              <th className="num">GST</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>{l.description}</td>
                <td>{l.hsnSac ?? ''}</td>
                <td className="num">
                  {l.quantity} {l.unit ?? ''}
                </td>
                <td className="num">{formatInr(l.unitPricePaise)}</td>
                <td className="num">
                  {l.discountPaise + l.overallDiscountPaise
                    ? formatInr(l.discountPaise + l.overallDiscountPaise)
                    : ''}
                </td>
                <td className="num">{formatInr(l.taxablePaise)}</td>
                <td className="num">
                  {formatInr(l.cgstPaise + l.sgstPaise + l.igstPaise + l.cessPaise)}
                  <div className="muted small">
                    {l.rateBp ? formatPercent(l.rateBp) : l.taxCode}
                  </div>
                </td>
                <td className="num">{formatInr(l.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid two">
        <section className="card">
          {inv.customerNotes && (
            <>
              <h3>Customer notes</h3>
              <p>{inv.customerNotes}</p>
            </>
          )}
          {inv.terms && (
            <>
              <h3>Terms and conditions</h3>
              <p>{inv.terms}</p>
            </>
          )}
          {!inv.customerNotes && !inv.terms && <span className="muted">No notes or terms.</span>}
        </section>
        <section className="card totals" aria-label="Invoice totals">
          <dl>
            <dt>Sub total</dt>
            <dd>{formatInr(inv.subtotalPaise)}</dd>
            {inv.discountPaise + inv.overallDiscountPaise > 0 && (
              <>
                <dt>Discount</dt>
                <dd>−{formatInr(inv.discountPaise + inv.overallDiscountPaise)}</dd>
              </>
            )}
            <dt>Taxable value</dt>
            <dd>{formatInr(inv.taxablePaise)}</dd>
            {inv.cgstPaise > 0 && (
              <>
                <dt>CGST</dt>
                <dd>{formatInr(inv.cgstPaise)}</dd>
                <dt>SGST</dt>
                <dd>{formatInr(inv.sgstPaise)}</dd>
              </>
            )}
            {inv.igstPaise > 0 && (
              <>
                <dt>IGST</dt>
                <dd>{formatInr(inv.igstPaise)}</dd>
              </>
            )}
            {inv.cessPaise > 0 && (
              <>
                <dt>Cess</dt>
                <dd>{formatInr(inv.cessPaise)}</dd>
              </>
            )}
            {inv.roundOffPaise !== 0 && (
              <>
                <dt>Round off</dt>
                <dd>{formatInr(inv.roundOffPaise)}</dd>
              </>
            )}
            <dt className="grand">Total</dt>
            <dd className="grand">{formatInr(inv.totalPaise)}</dd>
            {posted && (
              <>
                <dt>Balance due</dt>
                <dd>{formatInr(inv.balancePaise)}</dd>
              </>
            )}
          </dl>
        </section>
      </div>

      {inv.status !== 'draft' && (
        <section className="card flush">
          <h3 className="pad">Payments and credits</h3>
          <ApplicationsTable
            applications={inv.applications ?? []}
            side="invoice"
            canUndo={posted}
            onChanged={() => {
              data.reload();
              credits.reload();
            }}
          />
        </section>
      )}

      {posted && inv.balancePaise > 0 && (
        <RemindersCard
          invoiceId={inv.id}
          stopped={inv.remindersStopped}
          stopReason={inv.remindersStopReason}
          onChanged={data.reload}
        />
      )}
      <SentMessages documentId={inv.id} refreshKey={sent} />

      {writingOff && (
        <ReasonModal
          title={`Write off ${inv.invoiceNo}`}
          action={`Write off ${formatInr(inv.balancePaise)}`}
          withDate
          minDate={inv.invoiceDate}
          onClose={() => setWritingOff(false)}
          onSubmit={(reason, date) =>
            writeOffInvoice(inv.id, date, reason).then((v) => {
              setWritingOff(false);
              data.setData(v);
            })
          }
        >
          <p>
            The {formatInr(inv.balancePaise)} still due is booked to Bad debts and the invoice shows
            as paid. You can undo it from the list of payments and credits.
          </p>
        </ReasonModal>
      )}
      {voiding && (
        <VoidModal
          invoice={inv}
          onClose={() => setVoiding(false)}
          onDone={(v) => {
            setVoiding(false);
            data.setData(v);
          }}
        />
      )}
      {deleting && (
        <Modal
          title="Delete this draft?"
          onClose={() => setDeleting(false)}
          footer={
            <>
              <button type="button" onClick={() => setDeleting(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() =>
                  act(() => deleteInvoice(inv.id).then(() => navigate('/accounting/invoices')))
                }
              >
                Delete
              </button>
            </>
          }
        >
          <p>The draft is removed for good. It has no number or accounting entry yet.</p>
        </Modal>
      )}
    </>
  );
}

function VoidModal({
  invoice,
  onClose,
  onDone,
}: {
  invoice: InvoiceView;
  onClose: () => void;
  onDone: (v: InvoiceView) => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      onDone(await voidInvoice(invoice.id, reason.trim()));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Void ${invoice.invoiceNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="void-form" className="primary danger" disabled={busy}>
            Void invoice
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>
        The invoice keeps its number but stops counting: its journal is reversed on{' '}
        {formatDate(invoice.invoiceDate)}. To correct part of an invoice, use a credit note instead.
      </p>
      <form id="void-form" className="stack" onSubmit={submit}>
        <label>
          Reason*
          <input
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}

/** Where an invoice made from another document links to (B3d). */
const SOURCE_PATHS: Record<string, [string, string] | undefined> = {
  estimate: ['/accounting/estimates', 'Estimate'],
  sales_order: ['/accounting/sales-orders', 'Sales order'],
  challan: ['/accounting/delivery-challans', 'Delivery challan'],
};
