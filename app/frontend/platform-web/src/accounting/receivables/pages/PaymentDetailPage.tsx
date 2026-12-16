import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { DocumentButtons } from '../../documents/components/DocumentButtons';
import { SentMessages } from '../../documents/components/SentMessages';
import {
  ApplicationsTable,
  ApplyCreditModal,
  ReasonModal,
  RefundModal,
} from '../components/ReceivableParts';
import { MODE_LABELS } from '../paymentForm';
import { applyPayment, getPayment, refundPayment, voidPayment } from '../receivablesApi';

/** One payment (Zoho payment view): money, where it went, and what it paid. */
export function PaymentDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getPayment(id), id);
  const [dialog, setDialog] = useState<'apply' | 'refund' | 'void' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [sent, setSent] = useState(0);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const p = data.data;
  const posted = p.status === 'posted';
  const close = () => setDialog(null);
  /** The service returns the updated document: show it at once (no stale reload). */
  const done = (updated: typeof data.data) => {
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
            <Link to={`/accounting/customers/${p.customerId}`}>{p.customerName}</Link> ·{' '}
            {formatDate(p.paymentDate)} · {MODE_LABELS[p.mode]}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/payments-received">
              Back
            </Link>
            <DocumentButtons
              resource="payments-received"
              id={p.id}
              label={`receipt ${p.paymentNo}`}
              sendAs={posted ? 'payment_receipt' : undefined}
              onErrors={setErrors}
              onSent={() => setSent((x) => x + 1)}
            />
            {posted && p.unappliedPaise > 0 && (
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
      <ErrorList errors={[...data.errors, ...errors]} />
      {!posted && (
        <p className="notice warning">
          Voided on {formatDate(p.voidedAt?.slice(0, 10))}: {p.voidReason}. Its journals were
          reversed and the invoices it paid are owed again.
        </p>
      )}

      <div className="grid two">
        <section className="card details">
          <h3>Payment</h3>
          <dl>
            <dt>Deposited to</dt>
            <dd>{p.depositAccountName}</dd>
            <dt>Reference</dt>
            <dd>{p.referenceNo ?? '—'}</dd>
            {p.chequeNo && (
              <>
                <dt>Cheque</dt>
                <dd>
                  {p.chequeNo}
                  {p.chequeDate ? ` dated ${formatDate(p.chequeDate)}` : ''}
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
            <dt>Amount received</dt>
            <dd>{formatInr(p.amountPaise)}</dd>
            {p.bankChargesPaise > 0 && (
              <>
                <dt>Bank charges</dt>
                <dd>−{formatInr(p.bankChargesPaise)}</dd>
              </>
            )}
            {p.tdsPaise > 0 && (
              <>
                <dt>TDS deducted by customer</dt>
                <dd>{formatInr(p.tdsPaise)}</dd>
              </>
            )}
            <dt>Applied to invoices</dt>
            <dd>{formatInr(p.appliedPaise)}</dd>
            {p.refundedPaise > 0 && (
              <>
                <dt>Refunded</dt>
                <dd>{formatInr(p.refundedPaise)}</dd>
              </>
            )}
            <dt className="grand">Unused (advance)</dt>
            <dd className="grand">{formatInr(p.unappliedPaise)}</dd>
          </dl>
        </section>
      </div>

      <section className="card flush">
        <h3 className="pad">Invoices paid and refunds</h3>
        <ApplicationsTable
          applications={p.applications}
          side="source"
          canUndo={posted}
          onChanged={data.reload}
        />
      </section>

      <SentMessages documentId={p.id} refreshKey={sent} />
      {dialog === 'apply' && (
        <ApplyCreditModal
          title={`Apply ${p.paymentNo}`}
          customerId={p.customerId}
          availablePaise={p.unappliedPaise}
          minDate={p.paymentDate}
          onClose={close}
          onApply={(allocations, date) => applyPayment(p.id, allocations, date).then(done)}
        />
      )}
      {dialog === 'refund' && (
        <RefundModal
          title={`Refund from ${p.paymentNo}`}
          availablePaise={p.unappliedPaise}
          minDate={p.paymentDate}
          onClose={close}
          onRefund={(input) => refundPayment(p.id, input).then(done)}
        />
      )}
      {dialog === 'void' && (
        <ReasonModal
          title={`Void ${p.paymentNo}`}
          action="Void payment"
          onClose={close}
          onSubmit={(reason) => voidPayment(p.id, reason).then(done)}
        >
          <p>
            The payment keeps its number but stops counting: its journals are reversed and the
            invoices it paid are owed again. A refund made from it must be undone first.
          </p>
        </ReasonModal>
      )}
    </>
  );
}
