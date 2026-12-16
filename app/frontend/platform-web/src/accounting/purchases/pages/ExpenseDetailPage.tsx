import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import { getExpense, voidExpense } from '../purchasesApi';

/** One expense: what it was, the tax and where the money came from. */
export function ExpenseDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getExpense(id), id);
  const [voiding, setVoiding] = useState(false);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const x = data.data;
  const gst = x.cgstPaise + x.sgstPaise + x.igstPaise + x.cessPaise;

  return (
    <>
      <PageHeader
        title={
          <>
            Expense {formatDate(x.expenseDate)}{' '}
            {x.status === 'void' ? (
              <Badge tone="neutral">Void</Badge>
            ) : (
              <Badge tone="success">Recorded</Badge>
            )}
          </>
        }
        subtitle={x.expenseAccountName}
        actions={
          <>
            <Link className="button" to="/accounting/expenses">
              Back
            </Link>
            {x.status === 'posted' && (
              <button type="button" className="danger" onClick={() => setVoiding(true)}>
                Void
              </button>
            )}
          </>
        }
      />
      {x.status === 'void' && (
        <p className="notice warning">Voided: {x.voidReason}. Its journal was reversed.</p>
      )}
      <div className="grid two">
        <section className="card details">
          <dl>
            <dt>Paid through</dt>
            <dd>{x.paidThroughName}</dd>
            {x.vendorId && (
              <>
                <dt>Vendor</dt>
                <dd>
                  <Link to={`/accounting/vendors/${x.vendorId}`}>{x.vendorName}</Link>
                </dd>
              </>
            )}
            <dt>Reference</dt>
            <dd>{x.referenceNo ?? '—'}</dd>
            {x.description && (
              <>
                <dt>Description</dt>
                <dd>{x.description}</dd>
              </>
            )}
            {x.taxCode && (
              <>
                <dt>GST</dt>
                <dd>
                  {x.taxCode}
                  {x.hsnSac && ` · ${x.isService ? 'SAC' : 'HSN'} ${x.hsnSac}`}
                  {x.reverseCharge && ' · reverse charge'}
                  {x.itcBlocked && ' · ITC blocked'}
                </dd>
              </>
            )}
            <dt>Journal</dt>
            <dd>
              <Link to={`/accounting/journals/${x.journalId}`}>{x.journalNo}</Link>
            </dd>
            {x.notes && (
              <>
                <dt>Notes</dt>
                <dd>{x.notes}</dd>
              </>
            )}
          </dl>
        </section>
        <section className="card totals" aria-label="Expense amounts">
          <dl>
            <dt>Amount</dt>
            <dd>{formatInr(x.amountPaise)}</dd>
            <dt>GST</dt>
            <dd>{formatInr(gst)}</dd>
            {x.itcPaise > 0 && (
              <>
                <dt>Input credit taken</dt>
                <dd>{formatInr(x.itcPaise)}</dd>
              </>
            )}
            <dt className="grand">Total</dt>
            <dd className="grand">{formatInr(x.totalPaise)}</dd>
          </dl>
        </section>
      </div>
      {voiding && (
        <ReasonModal
          title="Void this expense"
          action="Void expense"
          onClose={() => setVoiding(false)}
          onSubmit={(reason) =>
            voidExpense(x.id, reason).then((v) => {
              setVoiding(false);
              data.setData(v);
            })
          }
        >
          <p>The expense stops counting and its journal is reversed.</p>
        </ReasonModal>
      )}
    </>
  );
}
