import '../ndr/ndr.css';
import './returns.css';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import {
  approveRefund,
  executeRefund,
  getRefund,
  markRefundCompleted,
  rejectRefund,
  retryRefund,
  updateRefundBankDetails,
} from './api';
import { bankDetailsValid, cleanBankDetails, humanise, readActor, saveActor } from './format';
import { BankFields } from './IssueRefundDialog';
import {
  BankDetailsInput,
  REFUND_REASON_LABELS,
  REFUND_SOURCE_LABELS,
  REFUND_STATUS_LABELS,
  RefundActionName,
  RefundRecord,
  refundStatusTone,
} from './types';
import { Dialog, KV, Timeline } from './ui';

const ACTION_ORDER: RefundActionName[] = [
  'approve',
  'execute',
  'retry',
  'mark_completed',
  'reject',
];
type DialogKind = RefundActionName | 'bank' | null;

/** Refund record (§7.4): approvals (maker-checker), execution, bank details, timeline. */
export function RefundRecordPage(): JSX.Element {
  const { id = '' } = useParams();
  const [f, setRefund] = useState<RefundRecord | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrors([]);
    try {
      setRefund(await getRefund(id));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(live: () => Promise<RefundRecord>, message?: string) {
    setBusy(true);
    setErrors([]);
    setNotice(null);
    try {
      setRefund(await live());
      setDialog(null);
      if (message) setNotice(message);
    } catch (error) {
      setErrors(errorMessages(error));
      setDialog(null);
    } finally {
      setBusy(false);
    }
  }

  if (!f)
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Refund</h1>
          </div>
          <div className="actions">
            <Link className="button" to="/orders/refunds">
              Back to refunds
            </Link>
          </div>
        </div>
        {errors.length > 0 ? <ErrorList errors={errors} /> : <p className="muted">Loading…</p>}
      </>
    );

  const byAction = new Map(f.actions.map((a) => [a.action, a]));
  const approvalsText = f.approvalsRequired
    ? `${f.approvalsGiven} of ${f.approvalsRequired} approval${f.approvalsRequired === 1 ? '' : 's'}`
    : 'Approved automatically (within the limit)';
  const canEditBank = f.source === 'bank_transfer' && !['completed', 'rejected'].includes(f.status);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            Refund <span className="mono">{f.refundNo}</span>{' '}
            <span className={`flag ${refundStatusTone(f.status)}`}>
              {REFUND_STATUS_LABELS[f.status] ?? humanise(f.status)}
            </span>
          </h1>
          <p>
            Order <Link to={`/orders/${f.orderId}`}>{f.orderNo}</Link>
            {f.returnId && (
              <>
                {' '}
                · Return <Link to={`/orders/returns/${f.returnId}`}>{f.returnNo}</Link>
              </>
            )}{' '}
            · {f.customerName ?? '—'} · created {formatDateTime(f.createdAt)}
            {f.requestedBy ? ` by ${f.requestedBy}` : ''}
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/refunds">
            Back to refunds
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      <section className="card">
        <div className="toolbar ndr-actions" aria-label="Refund actions">
          {ACTION_ORDER.filter((a) => byAction.has(a)).map((a) => {
            const info = byAction.get(a)!;
            return (
              <button
                key={a}
                type="button"
                className={a === 'reject' ? 'danger' : a === 'approve' ? 'primary' : undefined}
                disabled={busy || !info.enabled}
                title={info.enabled ? undefined : info.reason}
                onClick={() => {
                  if (a === 'execute')
                    void run(() => executeRefund(f.id), 'Refund sent for execution.');
                  else if (a === 'retry') void run(() => retryRefund(f.id), 'Refund retried.');
                  else setDialog(a);
                }}
              >
                {info.label}
              </button>
            );
          })}
          {byAction.size === 0 && <span className="faint">No actions available.</span>}
        </div>
        <dl className="kv-grid">
          <KV label="Amount">
            <strong>{formatPaise(f.amountPaise)}</strong>
          </KV>
          <KV label="Refund to">{REFUND_SOURCE_LABELS[f.source] ?? humanise(f.source)}</KV>
          <KV label="Reason">{REFUND_REASON_LABELS[f.reason] ?? humanise(f.reason)}</KV>
          <KV label="Approvals">{approvalsText}</KV>
          <KV label="Executed">
            {formatDateTime(f.executedAt)}
            {f.attempts ? <div className="cell-sub">{f.attempts} attempt(s)</div> : null}
          </KV>
          <KV label="Completed">{formatDateTime(f.completedAt)}</KV>
          <KV label="Gateway refund id">
            <span className="mono">{f.gatewayRefundId ?? '—'}</span>
            {f.gateway && <div className="cell-sub">{f.gateway}</div>}
          </KV>
          <KV label="UTR / reference">
            <span className="mono">{f.utr ?? '—'}</span>
          </KV>
        </dl>
        {f.failureReason && (
          <p className="danger">
            <strong>Failed:</strong> {f.failureReason}
          </p>
        )}
        {f.note && <p className="muted">Note: {f.note}</p>}
      </section>

      <div className="record-grid">
        <section className="card" aria-label="Approvals">
          <div className="card-head">
            <h2>Approvals</h2>
            <span className="faint">{approvalsText}</span>
          </div>
          {f.approvals.length ? (
            <div className="table-wrap">
              <table className="orders-table" aria-label="Approval history">
                <thead>
                  <tr>
                    <th>Decision</th>
                    <th>By</th>
                    <th>When</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {f.approvals.map((a, i) => (
                    <tr key={`${a.by}-${a.at}-${i}`}>
                      <td>
                        <span className={`flag ${a.decision === 'approved' ? 'good' : 'critical'}`}>
                          {humanise(a.decision)}
                        </span>
                      </td>
                      <td>{a.by}</td>
                      <td className="nowrap">{formatDateTime(a.at)}</td>
                      <td>{a.note ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              {f.status === 'pending_approval'
                ? 'Waiting for the first approval.'
                : 'No approvals were needed.'}
            </div>
          )}
        </section>

        {f.source === 'bank_transfer' && (
          <section className="card" aria-label="Bank details">
            <div className="card-head">
              <h2>Bank details</h2>
              {canEditBank && (
                <button type="button" className="ghost" onClick={() => setDialog('bank')}>
                  {f.bankDetails ? 'Edit' : 'Add bank details'}
                </button>
              )}
            </div>
            {f.bankDetails ? (
              <dl className="kv-grid">
                <KV label="Account holder">{f.bankDetails.accountName}</KV>
                <KV label="Account number">
                  <span className="mono">{f.bankDetails.accountNumberMasked}</span>
                </KV>
                <KV label="IFSC">
                  <span className="mono">{f.bankDetails.ifsc}</span>
                </KV>
              </dl>
            ) : (
              <div className="empty">
                No bank details yet. The refund cannot be paid until they are added.
              </div>
            )}
          </section>
        )}
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Timeline</h2>
        </div>
        <Timeline entries={f.timeline} />
      </section>

      {dialog && dialog !== 'execute' && dialog !== 'retry' && (
        <RefundDialog
          kind={dialog}
          refund={f}
          busy={busy}
          onClose={() => setDialog(null)}
          run={run}
        />
      )}
    </>
  );
}

function RefundDialog({
  kind,
  refund: f,
  busy,
  onClose,
  run,
}: {
  kind: 'approve' | 'reject' | 'mark_completed' | 'bank';
  refund: RefundRecord;
  busy: boolean;
  onClose: () => void;
  run: (live: () => Promise<RefundRecord>, message?: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [actor, setActor] = useState(readActor());
  const [bank, setBank] = useState<BankDetailsInput>({
    accountName: f.bankDetails?.accountName ?? '',
    accountNumber: '',
    ifsc: f.bankDetails?.ifsc ?? '',
  });
  const common = { busy, onClose };
  const actorField = (
    <label>
      Your name
      <input
        maxLength={128}
        placeholder="Approver name"
        value={actor}
        onChange={(e) => setActor(e.target.value)}
      />
      <span className="faint">
        Recorded on the approval. A second approval must come from someone else.
      </span>
    </label>
  );

  switch (kind) {
    case 'approve':
      return (
        <Dialog
          {...common}
          title={`Approve refund ${f.refundNo}`}
          confirmLabel="Approve"
          disabled={!actor.trim()}
          onConfirm={() => {
            saveActor(actor.trim());
            void run(
              () => approveRefund(f.id, text.trim() || undefined, actor.trim()),
              'Approval recorded.',
            );
          }}
        >
          <p className="muted">
            {formatPaise(f.amountPaise)} to {REFUND_SOURCE_LABELS[f.source] ?? humanise(f.source)}.{' '}
            {f.approvalsRequired > 1
              ? `This refund needs ${f.approvalsRequired} approvals (${f.approvalsGiven} given).`
              : ''}
          </p>
          {actorField}
          <label>
            Note (optional)
            <textarea
              rows={2}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    case 'reject':
      return (
        <Dialog
          {...common}
          danger
          title={`Reject refund ${f.refundNo}`}
          confirmLabel="Reject refund"
          disabled={text.trim().length < 3}
          onConfirm={() => {
            saveActor(actor.trim());
            void run(
              () => rejectRefund(f.id, text.trim(), actor.trim() || undefined),
              'Refund rejected.',
            );
          }}
        >
          {actorField}
          <label>
            Reason
            <textarea
              autoFocus
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    case 'mark_completed': {
      const bankTransfer = f.source === 'bank_transfer';
      return (
        <Dialog
          {...common}
          title={bankTransfer ? 'Mark paid' : 'Mark completed'}
          confirmLabel={bankTransfer ? 'Mark paid' : 'Mark completed'}
          disabled={bankTransfer && !text.trim()}
          onConfirm={() =>
            void run(
              () =>
                markRefundCompleted(
                  f.id,
                  bankTransfer ? { utr: text.trim() } : { reference: text.trim() || undefined },
                ),
              'Refund completed.',
            )
          }
        >
          <p className="muted">
            {bankTransfer
              ? 'Enter the UTR of the bank transfer you made to the customer.'
              : 'Use when the refund was completed outside the system.'}
          </p>
          <label>
            {bankTransfer ? 'UTR' : 'Reference (optional)'}
            <input
              autoFocus
              maxLength={bankTransfer ? 64 : 128}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    }
    case 'bank':
      return (
        <Dialog
          {...common}
          title="Bank details"
          confirmLabel="Save bank details"
          disabled={!bankDetailsValid(bank)}
          onConfirm={() =>
            void run(
              () => updateRefundBankDetails(f.id, cleanBankDetails(bank)),
              'Bank details saved.',
            )
          }
        >
          <p className="muted">The account number is stored masked on screens and exports.</p>
          <BankFields value={bank} onChange={setBank} />
        </Dialog>
      );
  }
}
