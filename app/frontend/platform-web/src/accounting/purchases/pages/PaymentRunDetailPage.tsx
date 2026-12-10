import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { saveFile } from '../../documents/fileActions';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import { RUN_STATUS_LABELS, RUN_STATUS_TONES } from '../purchaseForm';
import {
  approvePaymentRun,
  cancelPaymentRun,
  getPaymentRun,
  paymentRunBankFile,
  payPaymentRun,
} from '../purchasesApi';
import { PaymentRunView } from '../purchaseTypes';

/** One payment run: its bills by vendor, the approval, the bank file, and paying it. */
export function PaymentRunDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getPaymentRun(id), id);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'pay' | 'cancel' | null>(null);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const run = data.data;

  async function act(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      const result = await work();
      if (result && typeof result === 'object' && 'runNo' in result)
        data.setData(result as PaymentRunView);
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
            {run.runNo}{' '}
            <Badge tone={RUN_STATUS_TONES[run.status]}>{RUN_STATUS_LABELS[run.status]}</Badge>
          </>
        }
        subtitle={`${run.items.length} bills · ${run.vendors} vendors · pay on ${formatDate(run.paymentDate)}`}
        actions={
          <>
            <Link className="button" to="/accounting/payment-runs">
              Back
            </Link>
            {run.status === 'draft' && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => act(() => approvePaymentRun(run.id))}
              >
                Approve
              </button>
            )}
            {(run.status === 'approved' || run.status === 'paid') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(async () => saveFile(await paymentRunBankFile(run.id)))}
              >
                Download bank file
              </button>
            )}
            {run.status === 'approved' && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => setDialog('pay')}
              >
                Mark as paid
              </button>
            )}
            {(run.status === 'draft' || run.status === 'approved') && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setDialog('cancel')}
              >
                Cancel run
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {run.problems.length > 0 && run.status !== 'paid' && run.status !== 'cancelled' && (
        <section className="notice warning">
          <strong>Fix before the bank file:</strong>
          <ul>
            {run.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      )}
      {run.status === 'draft' && (
        <p className="notice">
          A second person approves the run (the maker cannot approve their own run).
        </p>
      )}
      {run.cancelReason && <p className="notice">Cancelled: {run.cancelReason}</p>}
      <section className="card details">
        <dl>
          <dt>Made by</dt>
          <dd>{run.createdBy}</dd>
          {run.approvedBy && (
            <>
              <dt>Approved by</dt>
              <dd>
                {run.approvedBy} on {formatDate(run.approvedAt?.slice(0, 10))}
              </dd>
            </>
          )}
          {run.paidAt && (
            <>
              <dt>Paid</dt>
              <dd>{formatDate(run.paidAt.slice(0, 10))}</dd>
            </>
          )}
          {run.notes && (
            <>
              <dt>Notes</dt>
              <dd>{run.notes}</dd>
            </>
          )}
        </dl>
      </section>
      <section className="card flush">
        <table>
          <thead>
            <tr>
              <th>Vendor</th>
              <th>Bill#</th>
              <th>Due date</th>
              <th className="num">Bill balance</th>
              <th className="num">Paying</th>
              <th>Payment</th>
            </tr>
          </thead>
          <tbody>
            {run.items.map((i) => (
              <tr key={i.id}>
                <td>
                  <Link to={`/accounting/vendors/${i.vendorId}`}>{i.vendorName}</Link>
                </td>
                <td>
                  <Link to={`/accounting/bills/${i.billId}`}>{i.billNo}</Link>
                </td>
                <td>{formatDate(i.dueDate)}</td>
                <td className="num">{formatInr(i.balancePaise)}</td>
                <td className="num">{formatInr(i.amountPaise)}</td>
                <td>
                  {i.paymentId && (
                    <Link to={`/accounting/payments-made/${i.paymentId}`}>{i.paymentNo}</Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={4}>Total</th>
              <th className="num">{formatInr(run.totalPaise)}</th>
              <th />
            </tr>
          </tfoot>
        </table>
      </section>
      {dialog === 'pay' && (
        <PayModal
          run={run}
          onClose={() => setDialog(null)}
          onPay={(body) =>
            payPaymentRun(run.id, body).then((v) => {
              setDialog(null);
              data.setData(v);
            })
          }
        />
      )}
      {dialog === 'cancel' && (
        <ReasonModal
          title={`Cancel ${run.runNo}`}
          action="Cancel run"
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            cancelPaymentRun(run.id, reason).then((v) => {
              setDialog(null);
              data.setData(v);
            })
          }
        >
          <p>The bills stay unpaid and can go in another run.</p>
        </ReasonModal>
      )}
    </>
  );
}

function PayModal({
  run,
  onPay,
  onClose,
}: {
  run: PaymentRunView;
  onPay: (body: { date?: string; referenceNo?: string }) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const [date, setDate] = useState(run.paymentDate);
  const [referenceNo, setReferenceNo] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await onPay({ date, referenceNo: referenceNo.trim() || undefined });
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Mark ${run.runNo} as paid`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="pay-run-form" className="primary" disabled={busy}>
            Record {run.vendors} payment(s)
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>
        Once the bank has made the transfers, this records one payment per vendor for{' '}
        {formatInr(run.totalPaise)} and settles the bills.
      </p>
      <form id="pay-run-form" className="stack" onSubmit={submit}>
        <label>
          Date paid*
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Bank batch reference
          <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}
