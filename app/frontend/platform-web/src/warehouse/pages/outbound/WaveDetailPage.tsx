import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  useCancelWaveMutation,
  useReleaseWaveMutation,
  useWaveQuery,
} from '../../api/warehouseApi';
import {
  ConfirmDialog,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  StatusBadge,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { OutboundNav, OutboundStatus, PickProgress } from './OutboundKit';

/**
 * One wave (spec §7.2): its orders and, once released, its pick lists with progress. A draft
 * is released (allocation pins bin + batch and the pick lists are written) or cancelled (its
 * orders go back to the ready list).
 */
export function WaveDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const report = useResultToast();
  const canManage = usePermission('wms.waves.manage');
  const { data: w, error, refetch, isLoading } = useWaveQuery(id);
  const [release, releaseState] = useReleaseWaveMutation();
  const [cancel, cancelState] = useCancelWaveMutation();
  const [releasing, setReleasing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !w) return <Skeleton lines={6} />;

  const draft = w.status === 'draft';
  const picked = w.picklists.reduce((s, p) => s + p.unitsPicked, 0);
  const short = w.picklists.reduce((s, p) => s + p.unitsShort, 0);

  return (
    <>
      <PageHeader
        title={`Wave ${w.waveNo}`}
        subtitle={
          <>
            {humanise(w.kind)} · {w.ruleName ?? 'ad-hoc criteria'} · {w.locationCode}{' '}
            <OutboundStatus status={w.status} />
          </>
        }
        crumbs={[
          { label: 'Outbound' },
          { label: 'Waves', to: '/warehouse/outbound/waves' },
          { label: w.waveNo },
        ]}
        actions={
          canManage &&
          draft && (
            <span className="wms-row-actions">
              <button
                type="button"
                className="wms-btn primary"
                disabled={releaseState.isLoading}
                onClick={() => setReleasing(true)}
              >
                Release
              </button>
              <button
                type="button"
                className="wms-btn"
                onClick={() => {
                  setReason('');
                  setCancelling(true);
                }}
              >
                Cancel draft
              </button>
            </span>
          )
        }
      />
      <OutboundNav />
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Summary</h2>
          <p>
            {formatQty(w.orderCount)} order(s) · {formatQty(w.lineCount)} line(s) ·{' '}
            {formatQty(w.unitCount)} unit(s)
            {!draft && ` · ${formatQty(w.picklistCount)} pick list(s)`}
          </p>
          {!draft && w.status !== 'cancelled' && (
            <PickProgress units={w.unitCount} picked={picked} short={short} />
          )}
          {draft && (
            <p className="wms-muted">
              Draft: stock is allocated (bin and batch) and pick lists are created when you release
              it.
            </p>
          )}
        </div>
        <div className="wms-card">
          <h2>Trail</h2>
          <ul className="wms-trail">
            <li>
              Created {formatDateTime(w.createdAt)} by {w.createdByName ?? 'System'}
            </li>
            {w.releasedAt && (
              <li>
                Released {formatDateTime(w.releasedAt)} by {w.releasedByName ?? '—'}
              </li>
            )}
            {w.completedAt && <li>Completed {formatDateTime(w.completedAt)}</li>}
            {w.cancelledReason && <li>Cancelled: {w.cancelledReason}</li>}
          </ul>
        </div>
      </div>
      {w.picklists.length > 0 && (
        <div className="wms-card">
          <h2>Pick lists</h2>
          <table className="wms-table">
            <thead>
              <tr>
                <th>Pick list</th>
                <th>Mode</th>
                <th className="num">Orders</th>
                <th>Progress</th>
                <th>Picker</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {w.picklists.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/warehouse/outbound/picklists/${p.id}`}>{p.picklistNo}</Link>
                  </td>
                  <td>{humanise(p.kind)}</td>
                  <td className="num">{formatQty(p.orderCount)}</td>
                  <td>
                    <PickProgress units={p.unitCount} picked={p.unitsPicked} short={p.unitsShort} />
                  </td>
                  <td>{p.assignedToName ?? 'Unassigned'}</td>
                  <td>
                    <OutboundStatus status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="wms-card">
        <h2>Orders</h2>
        {w.orders.length === 0 ? (
          <p className="wms-muted">No orders in this wave.</p>
        ) : (
          <table className="wms-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Courier</th>
                <th>Cut-off</th>
                <th className="num">Lines</th>
                <th className="num">Units</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {w.orders.map((o) => (
                <tr key={o.id}>
                  <td>
                    {o.orderNo ?? o.orderId}
                    {o.priority > 0 && (
                      <>
                        {' '}
                        <StatusBadge status="priority" tone="orange" label="Priority" />
                      </>
                    )}
                    {o.flagReason && <div className="wms-short">{o.flagReason}</div>}
                  </td>
                  <td>{o.courierAccountId ?? '—'}</td>
                  <td>{formatDateTime(o.cutoffAt)}</td>
                  <td className="num">{formatQty(o.lineCount)}</td>
                  <td className="num">{formatQty(o.unitCount)}</td>
                  <td>
                    <OutboundStatus status={o.status} />
                    {o.hasShort && <span className="wms-short"> · short</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <ConfirmDialog
        open={releasing}
        title={`Release ${w.waveNo}`}
        message={
          <p>
            Stock is allocated bin by bin (FEFO / FIFO by pick strategy) and the pick lists go to
            the floor. Orders that can't be fully picked from stock stay on the ready list.
          </p>
        }
        confirmLabel={releaseState.isLoading ? 'Releasing…' : 'Release'}
        onCancel={() => setReleasing(false)}
        onConfirm={async () => {
          const res = await release(w.id);
          const created = 'data' in res && res.data ? res.data.picklists.length : 0;
          if (report(res, `${w.waveNo} released: ${created} pick list(s)`)) setReleasing(false);
        }}
      />
      <Modal
        open={cancelling}
        title={`Cancel ${w.waveNo}`}
        onClose={() => setCancelling(false)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setCancelling(false)}>
              Keep draft
            </button>
            <button
              type="button"
              className="wms-btn danger"
              disabled={!reason.trim() || cancelState.isLoading}
              onClick={async () => {
                const res = await cancel({ id: w.id, reason: reason.trim() });
                if (report(res, `${w.waveNo} cancelled; its orders are ready again`))
                  setCancelling(false);
              }}
            >
              Cancel wave
            </button>
          </>
        }
      >
        <p>The orders go back to Ready to pick.</p>
        <TextInput
          label="Reason"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
        />
      </Modal>
    </>
  );
}
