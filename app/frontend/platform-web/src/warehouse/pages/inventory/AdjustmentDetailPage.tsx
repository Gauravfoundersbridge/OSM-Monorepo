import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAdjustmentActionMutation, useAdjustmentQuery } from '../../api/warehouseApi';
import type { AdjustmentDetail } from '../../api/types';
import {
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  StatusBadge,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { DocStatus, InventoryNav, StateBadge } from './InventoryKit';
import { useResultToast } from './inventory-utils';

type Action = 'submit' | 'approve' | 'reject' | 'post' | 'cancel';

const BLOCKED_COPY: Record<NonNullable<AdjustmentDetail['approvalBlockedBy']>, string> = {
  NOT_PERMITTED: 'You do not have approval rights for adjustments.',
  OWNER_REQUIRED: 'This adjustment is above the Owner threshold: only the Owner can approve it.',
  LIMIT_EXCEEDED: 'This adjustment is above your personal approval limit.',
  SELF: 'You submitted this adjustment, so someone else must approve it.',
};

/** Adjustment detail with its approval chain (P4-FE-05, spec §7.4). */
export function AdjustmentDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const { data: a, error, refetch, isLoading } = useAdjustmentQuery(id);
  const canAdjust = usePermission('wms.stock.adjust');
  const canApprovePerm = usePermission('wms.stock.approve_adjustment');
  const [act, { isLoading: busy }] = useAdjustmentActionMutation();
  const report = useResultToast();
  const [noteFor, setNoteFor] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  const [note, setNote] = useState('');
  const navigate = useNavigate();

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !a) return <Skeleton lines={6} />;

  const run = async (action: Action, withNote?: string): Promise<void> => {
    const result = await act({ id: a.id, action, note: withNote || undefined });
    const done: Record<Action, string> = {
      submit: 'Adjustment submitted',
      approve: 'Adjustment approved',
      reject: 'Adjustment rejected',
      post: 'Adjustment posted to the ledger',
      cancel: 'Adjustment cancelled',
    };
    if (report(result, done[action])) setNoteFor(null);
  };
  const showValue = a.totalValuePaise !== undefined;
  const pending = a.status === 'pending_approval';

  return (
    <>
      <PageHeader
        title={`Adjustment ${a.adjustmentNo}`}
        subtitle={
          <>
            {humanise(a.kind)} · {a.reasonLabel ?? humanise(a.reasonCode)} · {a.locationCode}{' '}
            <DocStatus status={a.status} />
          </>
        }
        crumbs={[
          { label: 'Inventory' },
          { label: 'Adjustments', to: '/warehouse/inventory/adjustments' },
          { label: a.adjustmentNo },
        ]}
        actions={
          <span className="wms-row-actions">
            {canAdjust && a.status === 'draft' && (
              <>
                <button
                  type="button"
                  className="wms-btn"
                  disabled={busy}
                  onClick={() => navigate(`/warehouse/inventory/adjustments/${a.id}/edit`)}
                >
                  Edit draft
                </button>
                <button
                  type="button"
                  className="wms-btn primary"
                  disabled={busy}
                  onClick={() => run('submit')}
                >
                  Submit
                </button>
              </>
            )}
            {canApprovePerm && pending && a.canApprove && (
              <>
                <button
                  type="button"
                  className="wms-btn primary"
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    setNoteFor('approve');
                  }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="wms-btn danger"
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    setNoteFor('reject');
                  }}
                >
                  Reject
                </button>
              </>
            )}
            {canAdjust && a.status === 'approved' && (
              <button
                type="button"
                className="wms-btn primary"
                disabled={busy}
                onClick={() => run('post')}
              >
                Post to ledger
              </button>
            )}
            {canAdjust && ['draft', 'pending_approval', 'approved'].includes(a.status) && (
              <button
                type="button"
                className="wms-btn"
                disabled={busy}
                onClick={() => {
                  setNote('');
                  setNoteFor('cancel');
                }}
              >
                Cancel adjustment
              </button>
            )}
          </span>
        }
      />
      <InventoryNav />
      {pending && (
        <div className="wms-card" role="status">
          <strong>Waiting for {humanise(a.requiredLevel)} approval.</strong>{' '}
          {a.approvalBlockedBy && canApprovePerm && (
            <span className="wms-muted">{BLOCKED_COPY[a.approvalBlockedBy]}</span>
          )}
          {a.thresholds && showValue && (
            <div className="wms-muted">
              Manager approval above {formatPaise(a.thresholds.managerPaise)}, Owner above{' '}
              {formatPaise(a.thresholds.ownerPaise)}.
            </div>
          )}
        </div>
      )}
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Summary</h2>
          {showValue && (
            <p>
              Loss {formatPaise(a.negativeValuePaise)} · Gain {formatPaise(a.positiveValuePaise)} ·
              Total {formatPaise(a.totalValuePaise)}
            </p>
          )}
          <p>Net quantity {a.netQty > 0 ? `+${formatQty(a.netQty)}` : formatQty(a.netQty)}</p>
          {a.note && <p>Note: {a.note}</p>}
          {a.sourceKind === 'batch_sweep' && (
            <StatusBadge status="sweep" tone="blue" label="Raised by the expiry / recall sweep" />
          )}
        </div>
        <div className="wms-card">
          <h2>Trail</h2>
          <ul className="wms-trail">
            <li>
              Raised {formatDateTime(a.createdAt)} by {a.createdByName ?? 'System'}
            </li>
            {a.submittedAt && (
              <li>
                Submitted {formatDateTime(a.submittedAt)} by {a.submittedByName ?? '—'}
              </li>
            )}
            {a.decidedAt && (
              <li>
                {a.status === 'rejected' ? 'Rejected' : 'Approved'} {formatDateTime(a.decidedAt)} by{' '}
                {a.decidedByName ?? '—'}
                {a.decisionNote ? `: “${a.decisionNote}”` : ''}
              </li>
            )}
            {a.postedAt && (
              <li>
                Posted {formatDateTime(a.postedAt)} by {a.postedByName ?? '—'} ·{' '}
                <Link to={`/warehouse/inventory/ledger?document_id=${a.adjustmentNo}`}>
                  ledger entries
                </Link>
              </li>
            )}
          </ul>
        </div>
      </div>
      <div className="wms-card">
        <h2>Lines</h2>
        <table className="wms-table">
          <thead>
            <tr>
              <th>#</th>
              <th>SKU</th>
              <th>Bin</th>
              <th>Batch</th>
              <th>State</th>
              <th className="num">Now in position</th>
              <th className="num">Change</th>
              {showValue && <th className="num">Value</th>}
            </tr>
          </thead>
          <tbody>
            {a.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>
                  {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                </td>
                <td>
                  {l.binCode ?? '—'}
                  {l.toBinCode ? ` → ${l.toBinCode}` : ''}
                </td>
                <td>{l.batchNo ?? '—'}</td>
                <td>
                  <StateBadge state={l.state} />
                </td>
                <td className="num">{formatQty(l.currentQty)}</td>
                <td className="num">{l.qtyDelta > 0 ? `+${l.qtyDelta}` : l.qtyDelta}</td>
                {showValue && <td className="num">{formatPaise(l.valuePaise)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal
        open={noteFor !== null}
        title={noteFor ? `${humanise(noteFor)} ${a.adjustmentNo}` : ''}
        onClose={() => setNoteFor(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setNoteFor(null)}>
              Back
            </button>
            <button
              type="button"
              className={`wms-btn ${noteFor === 'approve' ? 'primary' : 'danger'}`}
              disabled={busy || (noteFor !== 'approve' && !note.trim())}
              onClick={() => noteFor && run(noteFor, note.trim())}
            >
              {noteFor ? humanise(noteFor) : ''}
            </button>
          </>
        }
      >
        <TextInput
          label={noteFor === 'approve' ? 'Note (optional)' : 'Reason'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Modal>
    </>
  );
}
