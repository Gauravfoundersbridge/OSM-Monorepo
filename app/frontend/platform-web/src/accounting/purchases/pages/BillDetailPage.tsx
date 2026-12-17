import { formatFc, shortRate } from '../../fx/fxForm';
import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import { ConfirmDeleteModal, PayableApplicationsTable } from '../components/PayableParts';
import { PurchaseLinesView, PurchaseTaxFacts, PurchaseTotals } from '../components/PurchaseView';
import {
  BILL_STATUS_LABELS,
  BILL_STATUS_TONES,
  MATCH_LABELS,
  matchDifferences,
} from '../purchaseForm';
import { deleteBill, getBill, postBill, vendorCreditsAvailable, voidBill } from '../purchasesApi';
import { BillView } from '../purchaseTypes';

const MATCH_HINT = 'Correct the bill, or post it accepting';

/** One bill (Zoho bill view): vendor, lines, three-way match, TDS, payments and actions. */
export function BillDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { entity } = useEntity();
  const data = useAsync(() => getBill(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'void' | 'delete' | 'accept' | null>(null);
  const open = data.data?.status === 'posted' && data.data.balancePaise > 0;
  const credits = useAsync(
    async () => (open ? vendorCreditsAvailable(entity.id, data.data!.vendorId) : null),
    `${entity.id}|${data.data?.vendorId}|${open}|vendor-credits`,
  );

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const bill = data.data;
  const draft = bill.status === 'draft';
  const posted = bill.status === 'posted';
  const matchRefused = draft && errors.some((e) => e.startsWith(MATCH_HINT));

  async function act(work: () => Promise<BillView>) {
    setErrors([]);
    setBusy(true);
    try {
      data.setData(await work());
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
            Bill {bill.billNo}{' '}
            <Badge tone={BILL_STATUS_TONES[bill.displayStatus]}>
              {BILL_STATUS_LABELS[bill.displayStatus]}
            </Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/vendors/${bill.vendorId}`}>{bill.vendorName}</Link> ·{' '}
            {formatDate(bill.billDate)} · due {formatDate(bill.dueDate)}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/bills">
              Back
            </Link>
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
                <Link className="button" to={`/accounting/bills/${bill.id}/edit`}>
                  Edit
                </Link>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => act(() => postBill(bill.id))}
                >
                  Post
                </button>
              </>
            )}
            {posted && bill.balancePaise > 0 && (
              <Link
                className="button primary"
                to={`/accounting/payments-made/new?vendorId=${bill.vendorId}&billId=${bill.id}`}
              >
                Record payment
              </Link>
            )}
            {posted && (
              <Link className="button" to={`/accounting/vendor-credits/new?billId=${bill.id}`}>
                Create vendor credit
              </Link>
            )}
            {posted && bill.appliedPaise === 0 && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setDialog('void')}
              >
                Void
              </button>
            )}
          </>
        }
      />
      {matchRefused ? (
        <section className="notice warning">
          <strong>The bill does not match the purchase order or goods received:</strong>
          <ul>
            {matchDifferences(errors).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          Correct the bill, or{' '}
          <button type="button" disabled={busy} onClick={() => setDialog('accept')}>
            Post accepting differences
          </button>
        </section>
      ) : (
        <ErrorList errors={errors} />
      )}
      {bill.status === 'void' && (
        <p className="notice warning">
          Voided on {formatDate(bill.voidedAt?.slice(0, 10))}: {bill.voidReason}. Its journal was
          reversed.
        </p>
      )}
      {draft && !matchRefused && (
        <p className="notice">
          Draft: no accounting entry yet. Post it to book the purchase and owe the vendor.
        </p>
      )}
      {credits.data && credits.data.totalPaise > 0 && (
        <p className="notice">
          {bill.vendorName} has {formatInr(credits.data.totalPaise)} of unused credit:{' '}
          {credits.data.payments.map((p) => (
            <span key={p.id}>
              <Link to={`/accounting/payments-made/${p.id}`}>{p.paymentNo}</Link> (
              {formatInr(p.unappliedPaise)}){' '}
            </span>
          ))}
          {credits.data.vendorCredits.map((c) => (
            <span key={c.id}>
              <Link to={`/accounting/vendor-credits/${c.id}`}>{c.creditNo}</Link> (
              {formatInr(c.balancePaise)}){' '}
            </span>
          ))}
          — open one and choose <strong>Apply to bills</strong>.
        </p>
      )}

      <section className="card">
        <div className="grid">
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <PurchaseTaxFacts doc={bill} />
              {bill.tdsSection && (
                <>
                  <dt>TDS</dt>
                  <dd>
                    {bill.tdsSection} on {formatInr(bill.tdsBasePaise)}
                    {bill.tdsPaise ? ` = ${formatInr(bill.tdsPaise)}` : ' (worked out on posting)'}
                  </dd>
                </>
              )}
              {bill.itcPaise > 0 && (
                <>
                  <dt>Input credit</dt>
                  <dd>{formatInr(bill.itcPaise)}</dd>
                </>
              )}
            </dl>
          </div>
          <div className="details">
            <h3>Details</h3>
            <dl>
              {bill.currency && bill.currency !== 'INR' && (
                <>
                  <dt>Currency</dt>
                  <dd>
                    {formatFc(bill.currency, bill.fcTotalPaise)} at ₹{shortRate(bill.exchangeRate)}{' '}
                    per {bill.currency}
                    {bill.status === 'posted' && (
                      <div className="small muted">
                        Still owed {formatFc(bill.currency, bill.fcBalancePaise)}
                      </div>
                    )}
                  </dd>
                </>
              )}
              {bill.source === 'opening' && (
                <>
                  <dt>Opening balance</dt>
                  <dd>Brought forward from before Books</dd>
                </>
              )}
              <dt>Reference</dt>
              <dd>{bill.referenceNo ?? '—'}</dd>
              <dt>Terms</dt>
              <dd>{bill.paymentTermsDays ? `Net ${bill.paymentTermsDays}` : 'Due on receipt'}</dd>
              {bill.msmeDueDate && (
                <>
                  <dt>MSME pay-by</dt>
                  <dd>
                    {formatDate(bill.msmeDueDate)}{' '}
                    <span className="muted small">
                      (s.15 MSMED Act; later payment is disallowed u/s 43B(h))
                    </span>
                  </dd>
                </>
              )}
              {bill.purchaseOrderId && (
                <>
                  <dt>Purchase order</dt>
                  <dd>
                    <Link to={`/accounting/purchase-orders/${bill.purchaseOrderId}`}>
                      {bill.purchaseOrderNo}
                    </Link>
                  </dd>
                </>
              )}
              <dt>Match</dt>
              <dd>
                {draft && bill.purchaseOrderId
                  ? 'Checked against the order and goods received when posted'
                  : MATCH_LABELS[bill.matchStatus]}
                {bill.matchNote && <div className="muted small">{bill.matchNote}</div>}
              </dd>
              {bill.journalId && (
                <>
                  <dt>Journal</dt>
                  <dd>
                    <Link to={`/accounting/journals/${bill.journalId}`}>{bill.journalNo}</Link>
                  </dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </section>

      <PurchaseLinesView lines={bill.lines} />

      <div className="grid two">
        <section className="card">
          {bill.receiveMatches.length > 0 && (
            <>
              <h3>Goods received this bill clears</h3>
              <table>
                <tbody>
                  {bill.receiveMatches.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <Link to={`/accounting/purchase-receives/${m.receiveId}`}>
                          {m.receiveNo}
                        </Link>
                      </td>
                      <td className="num">{m.quantity}</td>
                      <td className="num">{formatInr(m.valuePaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {bill.landedCost.length > 0 && (
            <>
              <h3>Landed cost added to stock</h3>
              <table>
                <tbody>
                  {bill.landedCost.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <Link to={`/accounting/purchase-receives/${m.receiveId}`}>
                          {m.receiveNo}
                        </Link>
                      </td>
                      <td className="num">{formatInr(m.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {bill.notes && (
            <>
              <h3>Notes</h3>
              <p>{bill.notes}</p>
            </>
          )}
          {!bill.receiveMatches.length && !bill.landedCost.length && !bill.notes && (
            <span className="muted">No goods receipts, landed cost or notes.</span>
          )}
        </section>
        <PurchaseTotals doc={bill} label="Bill totals">
          {posted && (
            <>
              {bill.tdsPaise > 0 && (
                <>
                  <dt>TDS deducted</dt>
                  <dd>−{formatInr(bill.tdsPaise)}</dd>
                  <dt>Payable to vendor</dt>
                  <dd>{formatInr(bill.payablePaise)}</dd>
                </>
              )}
              <dt>Paid / credited</dt>
              <dd>{formatInr(bill.appliedPaise)}</dd>
              <dt className="grand">Balance due</dt>
              <dd className="grand">{formatInr(bill.balancePaise)}</dd>
            </>
          )}
        </PurchaseTotals>
      </div>

      {bill.status !== 'draft' && (
        <section className="card flush">
          <h3 className="pad">Payments and credits</h3>
          <PayableApplicationsTable
            applications={bill.applications}
            side="bill"
            canUndo={posted}
            onChanged={data.reload}
          />
        </section>
      )}

      {dialog === 'void' && (
        <ReasonModal
          title={`Void bill ${bill.billNo}`}
          action="Void bill"
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            voidBill(bill.id, reason).then((v) => {
              setDialog(null);
              data.setData(v);
            })
          }
        >
          <p>
            The bill stops counting: its journal is reversed, the goods received it cleared wait for
            a bill again and any TDS on it is reversed.
          </p>
        </ReasonModal>
      )}
      {dialog === 'delete' && (
        <ConfirmDeleteModal
          what={`bill ${bill.billNo}`}
          onClose={() => setDialog(null)}
          onDelete={() => deleteBill(bill.id).then(() => navigate('/accounting/bills'))}
        />
      )}
      {dialog === 'accept' && (
        <AcceptVarianceModal
          differences={matchDifferences(errors)}
          onClose={() => setDialog(null)}
          onPost={(note) =>
            postBill(bill.id, { varianceNote: note }).then((v) => {
              setDialog(null);
              setErrors([]);
              data.setData(v);
            })
          }
        />
      )}
    </>
  );
}

function AcceptVarianceModal({
  differences,
  onPost,
  onClose,
}: {
  differences: string[];
  onPost: (note: string) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (note.trim().length < 3) return setErrors(['Say why the differences are accepted']);
    setBusy(true);
    try {
      await onPost(note.trim());
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Post accepting differences"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="accept-form" className="primary" disabled={busy}>
            Post bill
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <ul>
        {differences.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ul>
      <p className="small muted">
        A price difference goes to Purchase price variance. The note is kept on the bill for the
        audit trail.
      </p>
      <form id="accept-form" className="stack" onSubmit={submit}>
        <label>
          Note*
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}
