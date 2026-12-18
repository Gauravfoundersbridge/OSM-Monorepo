import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAssignPicklistMutation, usePicklistQuery } from '../../api/warehouseApi';
import {
  ErrorState,
  ExpiryBadge,
  PageHeader,
  Skeleton,
  humanise,
  usePermission,
} from '../../components';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { OutboundNav, OutboundStatus, PickProgress } from './OutboundKit';
import { AssignModal } from './PicklistsPage';

const WORKABLE = ['open', 'assigned', 'in_progress'];

/** One pick list (spec §7.3): path-ordered lines, next bin, totes, short picks, assignment. */
export function PicklistDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const report = useResultToast();
  const canExecute = usePermission('wms.picking.execute');
  const canAssign = usePermission('wms.picking.assign');
  const { data: p, error, refetch, isLoading } = usePicklistQuery(id);
  const [assign, assignState] = useAssignPicklistMutation();
  const [assigning, setAssigning] = useState(false);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !p) return <Skeleton lines={6} />;

  const workable = WORKABLE.includes(p.status);
  const shorts = p.lines.filter((l) => l.qtyShort > 0);

  return (
    <>
      <PageHeader
        title={`Pick list ${p.picklistNo}`}
        subtitle={
          <>
            {humanise(p.kind)} pick ·{' '}
            <Link to={`/warehouse/outbound/waves/${p.waveId}`}>{p.waveNo}</Link> · {p.locationCode}{' '}
            <OutboundStatus status={p.status} />
          </>
        }
        crumbs={[
          { label: 'Outbound' },
          { label: 'Pick lists', to: '/warehouse/outbound/picklists' },
          { label: p.picklistNo },
        ]}
        actions={
          workable && (
            <span className="wms-row-actions">
              {canExecute && !p.assignedTo && (
                <button
                  type="button"
                  className="wms-btn primary"
                  disabled={assignState.isLoading}
                  onClick={async () =>
                    report(await assign({ id: p.id }), `${p.picklistNo} is yours`)
                  }
                >
                  Take
                </button>
              )}
              {canAssign && (
                <button type="button" className="wms-btn" onClick={() => setAssigning(true)}>
                  {p.assignedTo ? 'Reassign' : 'Assign'}
                </button>
              )}
            </span>
          )
        }
      />
      <OutboundNav />
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Progress</h2>
          <PickProgress units={p.unitCount} picked={p.unitsPicked} short={p.unitsShort} />
          <p>
            {formatQty(p.orderCount)} order(s) · {formatQty(p.lineCount)} line(s) ·{' '}
            {formatQty(p.binCount)} bin(s)
          </p>
          {p.next ? (
            <p>
              Next bin <strong>{p.next.binCode}</strong> (zone {p.next.zoneCode}) ·{' '}
              {formatQty(p.next.remaining)} unit(s)
            </p>
          ) : (
            workable && <p className="wms-muted">Nothing left to pick.</p>
          )}
        </div>
        <div className="wms-card">
          <h2>Picker and totes</h2>
          <p>{p.assignedToName ?? 'Unassigned'}</p>
          <p>
            Totes:{' '}
            {p.totes.length
              ? p.totes.map((t) => t.code).join(', ')
              : (p.toteCodes ?? []).join(', ') || 'none yet'}
          </p>
          <ul className="wms-trail">
            {p.startedAt && <li>Started {formatDateTime(p.startedAt)}</li>}
            {p.completedAt && (
              <li>
                Completed {formatDateTime(p.completedAt)}
                {p.durationS != null && ` in ${Math.round(p.durationS / 60)} min`}
                {p.binVisits != null && `, ${p.binVisits} bin visit(s)`}
              </li>
            )}
          </ul>
        </div>
      </div>
      {shorts.length > 0 && (
        <div className="wms-card">
          <h2>Short picks</h2>
          <p className="wms-muted">
            Short units were released back to OMS, held in the bin and a count task was opened.{' '}
            <Link to="/warehouse/outbound/picklists?view=counts">Count tasks</Link>
          </p>
          <ul className="wms-trail">
            {shorts.map((l) => (
              <li key={l.id}>
                {formatQty(l.qtyShort)} × {l.skuCode} in {l.binCode} for {l.orderNo ?? l.orderId} —{' '}
                {l.shortReason ?? 'no reason'}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="wms-card">
        <h2>Lines (path order)</h2>
        <table className="wms-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Bin</th>
              <th>SKU</th>
              <th>Batch</th>
              <th>Order</th>
              <th>Slot · tote</th>
              <th className="num">To pick</th>
              <th className="num">Picked</th>
              <th className="num">Short</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.sequence}</td>
                <td>
                  {l.binCode} <span className="wms-muted">{l.zoneCode}</span>
                  {l.skippedAt && <div className="wms-muted">skipped</div>}
                </td>
                <td>
                  {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                </td>
                <td>
                  {l.batchNo ?? '—'} {l.expiresOn && <ExpiryBadge expiresOn={l.expiresOn} />}
                </td>
                <td>{l.orderNo ?? l.orderId}</td>
                <td>
                  {l.toteSlot ?? '—'}
                  {l.toteCode ? ` · ${l.toteCode}` : ''}
                </td>
                <td className="num">{formatQty(l.qtyToPick)}</td>
                <td className="num">{formatQty(l.qtyPicked)}</td>
                <td className="num">{l.qtyShort ? formatQty(l.qtyShort) : '—'}</td>
                <td>
                  <OutboundStatus status={l.status} />
                  {l.pickedByName && <div className="wms-muted">{l.pickedByName}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {assigning && <AssignModal picklist={p} onClose={() => setAssigning(false)} />}
    </>
  );
}
