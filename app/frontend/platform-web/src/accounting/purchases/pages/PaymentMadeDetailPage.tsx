import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal, RefundModal } from '../../receivables/components/ReceivableParts';
import { MODE_LABELS } from '../../receivables/paymentForm';
import { ApplyToBillsModal, PayableApplicationsTable } from '../components/PayableParts';
import {
  applyPaymentMade,
  getPaymentMade,
  refundPaymentMade,
  voidPaymentMade,
} from '../purchasesApi';
import { PaymentMadeView } from '../purchaseTypes';

/** One payment made: money, where it came from, and what it paid. */
export function PaymentMadeDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getPaymentMade(id), id);
  const [dialog, setDialog] = useState<'apply' | 'refund' | 'void' | null>(null);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const p = data.data;
  const posted = p.status === 'posted';
  const close = () => setDialog(null);
  const done = (updated: PaymentMadeView) => {
    setDialog(null);
    data.setData(updated);
  };

  return (
    <>
      <PageHeader
        title={
          <>
            {p.paymentNo}{' '}
            {posted ? (
              <Badge tone={p.unappliedPaise ? 'warning' : 'success'}>
                {p.unappliedPaise ? 'Advance left' : 'Recorded'}
              </Badge>
            ) : (
              <Badge tone="neutral">Void</Badge>
            )}
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/vendors/${p.vendorId}`}>{p.vendorName}</Link> ·{' '}
            {formatDate(p.paymentDate)} · {MODE_LABELS[p.mode]}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/payments-made">
              Back
            </Link>
            {posted && p.unappliedPaise > 0 && (
              <>
                <button type="button" onClick={() => setDialog('refund')}>
                  Vendor refund
                </button>
                <button type="button" className="primary" onClick={() => setDialog('apply')}>
                  Apply to bills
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
      <ErrorList errors={data.errors} />
      {!posted && (
        <p className="notice warning">
          Voided: {p.voidReason}. Its journals were reversed and the bills it paid are owed again.
        </p>
      )}
      <div className="grid two">
        <section className="card details">
          <h3>Payment</h3>
          <dl>
            <dt>Paid through</dt>
            <dd>{p.paidThroughName}</dd>
            <dt>Reference</dt>
            <dd>{p.referenceNo ?? '—'}</dd>
            {p.chequeNo && (
              <>
                <dt>Cheque</dt>
                <dd>{p.chequeNo}</dd>
              </>
            )}
            {p.paymentRunId && (
              <>
                <dt>Payment run</dt>
                <dd>
                  <Link to={`/accounting/payment-runs/${p.paymentRunId}`}>Open the run</Link>
                </dd>
              </>
            )}
            <dt>Journal</dt>
            <dd>
              <Link to={`/accounting/journals/${p.journalId}`}>{p.journalNo}</Link>
            </dd>
            {p.notes && (
              <>
                <dt>Notes</dt>
                <dd>{p.notes}</dd>
              </>
            )}
          </dl>
        </section>
        <section className="card totals" aria-label="Payment amounts">
          <dl>
            <dt>Amount paid</dt>
            <dd>{formatInr(p.amountPaise)}</dd>
            {p.bankChargesPaise > 0 && (
              <>
                <dt>Bank charges</dt>
                <dd>{formatInr(p.bankChargesPaise)}</dd>
              </>
            )}
            <dt>Applied to bills</dt>
            <dd>{formatInr(p.appliedPaise)}</dd>
            {p.refundedPaise > 0 && (
              <>
                <dt>Refunded by vendor</dt>
                <dd>{formatInr(p.refundedPaise)}</dd>
              </>
            )}
            <dt className="grand">Unused (advance)</dt>
            <dd className="grand">{formatInr(p.unappliedPaise)}</dd>
          </dl>
        </section>
      </div>
      <section className="card flush">
        <h3 className="pad">Bills paid and refunds</h3>
        <PayableApplicationsTable
          applications={p.applications}
          side="source"
          canUndo={posted}
          onChanged={data.reload}
        />
      </section>
      {dialog === 'apply' && (
        <ApplyToBillsModal
          title={`Apply ${p.paymentNo}`}
          vendorId={p.vendorId}
          availablePaise={p.unappliedPaise}
          minDate={p.paymentDate}
          onClose={close}
          onApply={(allocations, date) => applyPaymentMade(p.id, allocations, date).then(done)}
        />
      )}
      {dialog === 'refund' && (
        <RefundModal
          title={`Refund of ${p.paymentNo} from the vendor`}
          accountLabel="Deposited to"
          availablePaise={p.unappliedPaise}
          minDate={p.paymentDate}
          onClose={close}
          onRefund={(input) => refundPaymentMade(p.id, input).then(done)}
        />
      )}
      {dialog === 'void' && (
        <ReasonModal
          title={`Void ${p.paymentNo}`}
          action="Void payment"
          onClose={close}
          onSubmit={(reason) => voidPaymentMade(p.id, reason).then(done)}
        >
          <p>
            The payment keeps its number but stops counting: its journals are reversed and the bills
            it paid are owed again. A refund recorded on it must be undone first.
          </p>
        </ReasonModal>
      )}
    </>
  );
}
