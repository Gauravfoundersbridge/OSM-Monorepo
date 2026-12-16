import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal, RefundModal } from '../../receivables/components/ReceivableParts';
import {
  ApplyToBillsModal,
  ConfirmDeleteModal,
  PayableApplicationsTable,
} from '../components/PayableParts';
import { PurchaseLinesView, PurchaseTaxFacts, PurchaseTotals } from '../components/PurchaseView';
import { CREDIT_STATUS, VENDOR_CREDIT_REASONS, vendorCreditStatus } from '../purchaseForm';
import {
  applyVendorCredit,
  deleteVendorCredit,
  getVendorCredit,
  postVendorCredit,
  refundVendorCredit,
  voidVendorCredit,
} from '../purchasesApi';
import { VendorCreditView } from '../purchaseTypes';

/** One vendor credit: lines, tax reversed, and where the credit went. */
export function VendorCreditDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const data = useAsync(() => getVendorCredit(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [dialog, setDialog] = useState<'apply' | 'refund' | 'void' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const c = data.data;
  const status = vendorCreditStatus(c);
  const posted = c.status === 'posted';
  const close = () => setDialog(null);
  const done = (v: VendorCreditView) => {
    setDialog(null);
    data.setData(v);
  };

  return (
    <>
      <PageHeader
        title={
          <>
            {c.creditNo ?? 'Draft vendor credit'}{' '}
            <Badge tone={CREDIT_STATUS[status][1]}>{CREDIT_STATUS[status][0]}</Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/vendors/${c.vendorId}`}>{c.vendorName}</Link> ·{' '}
            {formatDate(c.creditDate)} · {VENDOR_CREDIT_REASONS[c.reason]}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/vendor-credits">
              Back
            </Link>
            {c.status === 'draft' && (
              <>
                <button type="button" className="danger" onClick={() => setDialog('delete')}>
                  Delete
                </button>
                <Link className="button" to={`/accounting/vendor-credits/${c.id}/edit`}>
                  Edit
                </Link>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={async () => {
                    setErrors([]);
                    setBusy(true);
                    try {
                      data.setData(await postVendorCredit(c.id));
                    } catch (error) {
                      setErrors(errorMessages(error));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Post
                </button>
              </>
            )}
            {posted && c.balancePaise > 0 && (
              <>
                <button type="button" onClick={() => setDialog('refund')}>
                  Refund from vendor
                </button>
                <button type="button" className="primary" onClick={() => setDialog('apply')}>
                  Apply to bills
                </button>
              </>
            )}
            {posted && c.appliedPaise + c.refundedPaise === 0 && (
              <button type="button" className="danger" onClick={() => setDialog('void')}>
                Void
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {c.status === 'void' && (
        <p className="notice warning">Voided: {c.voidReason}. Its journal was reversed.</p>
      )}
      <section className="card">
        <div className="grid">
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <PurchaseTaxFacts doc={c} />
              {c.itcPaise > 0 && (
                <>
                  <dt>Input credit reversed</dt>
                  <dd>{formatInr(c.itcPaise)}</dd>
                </>
              )}
            </dl>
          </div>
          <div className="details">
            <h3>Details</h3>
            <dl>
              {c.billId && (
                <>
                  <dt>Against bill</dt>
                  <dd>
                    <Link to={`/accounting/bills/${c.billId}`}>{c.billNo}</Link>
                  </dd>
                </>
              )}
              <dt>Vendor&apos;s reference</dt>
              <dd>{c.referenceNo ?? '—'}</dd>
              {c.journalId && (
                <>
                  <dt>Journal</dt>
                  <dd>
                    <Link to={`/accounting/journals/${c.journalId}`}>{c.journalNo}</Link>
                  </dd>
                </>
              )}
              {c.notes && (
                <>
                  <dt>Notes</dt>
                  <dd>{c.notes}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </section>
      <PurchaseLinesView lines={c.lines} />
      <div className="grid two">
        <section className="card flush">
          <h3 className="pad">Applied to bills and refunds</h3>
          <PayableApplicationsTable
            applications={c.applications}
            side="source"
            canUndo={posted}
            onChanged={data.reload}
          />
        </section>
        <PurchaseTotals doc={c} label="Credit totals">
          {posted && (
            <>
              <dt>Applied</dt>
              <dd>{formatInr(c.appliedPaise)}</dd>
              <dt>Refunded</dt>
              <dd>{formatInr(c.refundedPaise)}</dd>
              <dt className="grand">Balance</dt>
              <dd className="grand">{formatInr(c.balancePaise)}</dd>
            </>
          )}
        </PurchaseTotals>
      </div>
      {dialog === 'apply' && (
        <ApplyToBillsModal
          title={`Apply ${c.creditNo}`}
          vendorId={c.vendorId}
          availablePaise={c.balancePaise}
          minDate={c.creditDate}
          onClose={close}
          onApply={(allocations, date) => applyVendorCredit(c.id, allocations, date).then(done)}
        />
      )}
      {dialog === 'refund' && (
        <RefundModal
          title={`Refund of ${c.creditNo} from the vendor`}
          accountLabel="Deposited to"
          availablePaise={c.balancePaise}
          minDate={c.creditDate}
          onClose={close}
          onRefund={(input) => refundVendorCredit(c.id, input).then(done)}
        />
      )}
      {dialog === 'void' && (
        <ReasonModal
          title={`Void ${c.creditNo}`}
          action="Void credit"
          onClose={close}
          onSubmit={(reason) => voidVendorCredit(c.id, reason).then(done)}
        >
          <p>The credit stops counting and its journal (and input credit reversal) is undone.</p>
        </ReasonModal>
      )}
      {dialog === 'delete' && (
        <ConfirmDeleteModal
          what="vendor credit"
          onClose={close}
          onDelete={() =>
            deleteVendorCredit(c.id).then(() => navigate('/accounting/vendor-credits'))
          }
        />
      )}
    </>
  );
}
