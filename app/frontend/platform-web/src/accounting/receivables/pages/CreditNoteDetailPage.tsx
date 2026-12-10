import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { DocumentButtons } from '../../documents/components/DocumentButtons';
import { SentMessages } from '../../documents/components/SentMessages';
import {
  formatPercent,
  GSTR1_TABLE_LABELS,
  STATE_NAMES,
  TREATMENT_LABELS,
} from '../../tax/taxLabels';
import {
  ApplicationsTable,
  ApplyCreditModal,
  ReasonModal,
  RefundModal,
} from '../components/ReceivableParts';
import { CREDIT_STATUS_LABELS, CREDIT_STATUS_TONES, REASON_LABELS } from '../paymentForm';
import {
  applyCreditNote,
  deleteCreditNote,
  getCreditNote,
  postCreditNote,
  refundCreditNote,
  voidCreditNote,
} from '../receivablesApi';

/** One credit note: lines, GST reversed, and where the credit went. */
export function CreditNoteDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const data = useAsync(() => getCreditNote(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [dialog, setDialog] = useState<'apply' | 'refund' | 'void' | 'delete' | null>(null);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const n = data.data;
  const draft = n.status === 'draft';
  const posted = n.status === 'posted';
  const close = () => setDialog(null);
  /** The service returns the updated document: show it at once (no stale reload). */
  const done = (updated: typeof data.data) => {
    setDialog(null);
    data.setData(updated);
  };

  async function post() {
    setErrors([]);
    setBusy(true);
    try {
      data.setData(await postCreditNote(n.id));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {n.creditNoteNo ?? 'Draft credit note'}{' '}
            <Badge tone={CREDIT_STATUS_TONES[n.displayStatus]}>
              {CREDIT_STATUS_LABELS[n.displayStatus]}
            </Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/customers/${n.customerId}`}>{n.customerName}</Link> ·{' '}
            {formatDate(n.creditNoteDate)} · {REASON_LABELS[n.reason]}
            {n.invoiceId && (
              <>
                {' '}
                · against{' '}
                <Link to={`/accounting/invoices/${n.invoiceId}`}>{n.originalInvoiceNo}</Link>
              </>
            )}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/credit-notes">
              Back
            </Link>
            <DocumentButtons
              resource="credit-notes"
              id={n.id}
              label={n.creditNoteNo ?? 'credit note'}
              sendAs={posted ? 'credit_note' : undefined}
              onErrors={setErrors}
              onSent={() => setSent((x) => x + 1)}
            />
            {draft && (
              <>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => setDialog('delete')}
                >
                  Delete
                </button>
                <Link className="button" to={`/accounting/credit-notes/${n.id}/edit`}>
                  Edit
                </Link>
                <button type="button" className="primary" disabled={busy} onClick={post}>
                  Post
                </button>
              </>
            )}
            {posted && n.balancePaise > 0 && (
              <>
                <button type="button" onClick={() => setDialog('refund')}>
                  Refund
                </button>
                <button type="button" className="primary" onClick={() => setDialog('apply')}>
                  Apply to invoices
                </button>
              </>
            )}
            {posted && (
              <button type="button" className="danger" onClick={() => setDialog('void')}>
                Void
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {draft && (
        <p className="notice">
          Draft: no number and no accounting entry yet. Posting numbers it, reverses the sale and
          its GST, and puts the credit on {n.originalInvoiceNo ?? 'the customer'}.
        </p>
      )}
      {n.status === 'void' && (
        <p className="notice warning">
          Voided on {formatDate(n.voidedAt?.slice(0, 10))}: {n.voidReason}. Its journals were
          reversed.
        </p>
      )}
      {n.issues.length > 0 && (
        <ul className="notice warning">
          {n.issues.map((issue, i) => (
            <li key={i}>{issue.message}</li>
          ))}
        </ul>
      )}

      <section className="card">
        <div className="grid">
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <dt>Treatment</dt>
              <dd>{TREATMENT_LABELS[n.gstTreatment]}</dd>
              <dt>Customer GSTIN</dt>
              <dd>{n.customerGstin ?? '—'}</dd>
              <dt>Place of supply</dt>
              <dd>
                {n.placeOfSupply} · {STATE_NAMES[n.placeOfSupply] ?? ''}
              </dd>
              {n.gstr1Table && (
                <>
                  <dt>GSTR-1</dt>
                  <dd>
                    {n.gstr1Table === '9B'
                      ? '9B · credit/debit notes'
                      : (GSTR1_TABLE_LABELS[n.gstr1Table] ?? n.gstr1Table)}
                  </dd>
                </>
              )}
            </dl>
          </div>
          <div className="details">
            <h3>Details</h3>
            <dl>
              {n.originalInvoiceNo && (
                <>
                  <dt>Original invoice</dt>
                  <dd>
                    {n.originalInvoiceNo} of {formatDate(n.originalInvoiceDate)}
                  </dd>
                </>
              )}
              <dt>Reference</dt>
              <dd>{n.referenceNo ?? '—'}</dd>
              {n.journalId && (
                <>
                  <dt>Journal</dt>
                  <dd>
                    <Link to={`/accounting/journals/${n.journalId}`}>{n.journalNo}</Link>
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
              <th className="num">Taxable</th>
              <th className="num">GST</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {n.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>{l.description}</td>
                <td>{l.hsnSac ?? ''}</td>
                <td className="num">
                  {l.quantity} {l.unit ?? ''}
                </td>
                <td className="num">{formatInr(l.unitPricePaise)}</td>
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
          {n.notes ? <p>{n.notes}</p> : <span className="muted">No notes.</span>}
        </section>
        <section className="card totals" aria-label="Credit note totals">
          <dl>
            <dt>Taxable value</dt>
            <dd>{formatInr(n.taxablePaise)}</dd>
            {n.cgstPaise > 0 && (
              <>
                <dt>CGST</dt>
                <dd>{formatInr(n.cgstPaise)}</dd>
                <dt>SGST</dt>
                <dd>{formatInr(n.sgstPaise)}</dd>
              </>
            )}
            {n.igstPaise > 0 && (
              <>
                <dt>IGST</dt>
                <dd>{formatInr(n.igstPaise)}</dd>
              </>
            )}
            {n.cessPaise > 0 && (
              <>
                <dt>Cess</dt>
                <dd>{formatInr(n.cessPaise)}</dd>
              </>
            )}
            {n.roundOffPaise !== 0 && (
              <>
                <dt>Round off</dt>
                <dd>{formatInr(n.roundOffPaise)}</dd>
              </>
            )}
            <dt className="grand">Total credit</dt>
            <dd className="grand">{formatInr(n.totalPaise)}</dd>
            {posted && (
              <>
                <dt>Used on invoices</dt>
                <dd>{formatInr(n.appliedPaise)}</dd>
                {n.refundedPaise > 0 && (
                  <>
                    <dt>Refunded</dt>
                    <dd>{formatInr(n.refundedPaise)}</dd>
                  </>
                )}
                <dt>Credit left</dt>
                <dd>{formatInr(n.balancePaise)}</dd>
              </>
            )}
          </dl>
        </section>
      </div>

      {n.status !== 'draft' && (
        <section className="card flush">
          <h3 className="pad">Where the credit went</h3>
          <ApplicationsTable
            applications={n.applications}
            side="source"
            canUndo={posted}
            onChanged={data.reload}
          />
        </section>
      )}

      <SentMessages documentId={n.id} refreshKey={sent} />
      {dialog === 'apply' && (
        <ApplyCreditModal
          title={`Apply ${n.creditNoteNo}`}
          customerId={n.customerId}
          availablePaise={n.balancePaise}
          minDate={n.creditNoteDate}
          onClose={close}
          onApply={(allocations, date) => applyCreditNote(n.id, allocations, date).then(done)}
        />
      )}
      {dialog === 'refund' && (
        <RefundModal
          title={`Refund ${n.creditNoteNo}`}
          availablePaise={n.balancePaise}
          minDate={n.creditNoteDate}
          onClose={close}
          onRefund={(input) => refundCreditNote(n.id, input).then(done)}
        />
      )}
      {dialog === 'void' && (
        <ReasonModal
          title={`Void ${n.creditNoteNo}`}
          action="Void credit note"
          onClose={close}
          onSubmit={(reason) => voidCreditNote(n.id, reason).then(done)}
        >
          <p>
            Its journals are reversed: the sale and GST stand again and the invoices it credited are
            owed again. A refund made from it must be undone first.
          </p>
        </ReasonModal>
      )}
      {dialog === 'delete' && (
        <Modal
          title="Delete this draft?"
          onClose={close}
          footer={
            <>
              <button type="button" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() =>
                  deleteCreditNote(n.id)
                    .then(() => navigate('/accounting/credit-notes'))
                    .catch((error) => {
                      close();
                      setErrors(errorMessages(error));
                    })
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
