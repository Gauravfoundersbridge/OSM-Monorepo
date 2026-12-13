import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  useCloseExpectationMutation,
  useCreateGrnMutation,
  useExpectationQuery,
  useSetAppointmentMutation,
} from '../../api/warehouseApi';
import {
  ConfirmDialog,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  TextInput,
  usePermission,
} from '../../components';
import { formatDate, useReasonOptions, useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { InboundNav, InboundStatus, ReceivedOf } from './InboundKit';
import { KIND_LABELS } from './inbound-utils';

const OPEN = ['expected', 'overdue', 'partially_received'];

/** One expected receipt: lines with open quantity, its GRNs, appointment, close short. */
export function ExpectationDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const report = useResultToast();
  const { data: e, error, refetch, isLoading } = useExpectationQuery(id);
  const canReceive = usePermission('wms.inbound.receive');
  const canClose = usePermission('wms.inbound.post_grn');
  const [startGrn, startState] = useCreateGrnMutation();
  const [closeShort, closeState] = useCloseExpectationMutation();
  const [setSlot, slotState] = useSetAppointmentMutation();
  const closeReasons = useReasonOptions(['close_short']);
  const [closing, setClosing] = useState(false);
  const [slotOpen, setSlotOpen] = useState(false);
  const [slot, setSlotValue] = useState({ at: '', dock: '' });

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !e) return <Skeleton lines={6} />;

  const open = OPEN.includes(e.status);
  const activeGrn = e.grns.find((g) => ['open', 'counting'].includes(g.status));
  const expected = e.lines.reduce((s, l) => s + l.expectedQty, 0);
  const received = e.lines.reduce((s, l) => s + l.receivedQty, 0);

  const receive = async (): Promise<void> => {
    const result = await startGrn({ locationId: e.locationId, expectationId: e.id });
    if (report(result, 'GRN started') && 'data' in result && result.data)
      navigate(`/warehouse/inbound/grns/${result.data.id}`);
  };

  return (
    <>
      <PageHeader
        title={`${KIND_LABELS[e.kind]} ${e.referenceNo}`}
        subtitle={
          <>
            {e.expectationNo} · {e.vendorName ?? 'No vendor'} · due {formatDate(e.expectedOn)} ·{' '}
            {e.locationCode} <InboundStatus status={e.status} />
          </>
        }
        crumbs={[
          { label: 'Inbound' },
          { label: 'Expected receipts', to: '/warehouse/inbound/expected' },
          { label: e.expectationNo },
        ]}
        actions={
          <span className="wms-row-actions">
            {canReceive && open && activeGrn && (
              <Link className="wms-btn primary" to={`/warehouse/inbound/grns/${activeGrn.id}`}>
                Continue {activeGrn.grnNo}
              </Link>
            )}
            {canReceive && open && !activeGrn && (
              <button
                type="button"
                className="wms-btn primary"
                disabled={startState.isLoading}
                onClick={receive}
              >
                Receive
              </button>
            )}
            {canReceive && open && (
              <button
                type="button"
                className="wms-btn"
                onClick={() => {
                  setSlotValue({ at: e.appointmentAt?.slice(0, 16) ?? '', dock: e.dock ?? '' });
                  setSlotOpen(true);
                }}
              >
                {e.appointmentAt ? 'Change slot' : 'Book unloading slot'}
              </button>
            )}
            {canClose && open && (
              <button
                type="button"
                className="wms-btn"
                disabled={Boolean(activeGrn)}
                title={activeGrn ? `Finish or cancel ${activeGrn.grnNo} first` : undefined}
                onClick={() => setClosing(true)}
              >
                Close short
              </button>
            )}
          </span>
        }
      />
      <InboundNav />
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Summary</h2>
          <p>
            Received <ReceivedOf received={received} expected={expected} /> across {e.lines.length}{' '}
            SKUs
          </p>
          {e.appointmentAt && (
            <p>
              Unloading slot {formatDateTime(e.appointmentAt)}
              {e.dock ? ` at ${e.dock}` : ''}
            </p>
          )}
          {e.notes && <p>Note: {e.notes}</p>}
        </div>
        <div className="wms-card">
          <h2>Trail</h2>
          <ul className="wms-trail">
            <li>
              Created {formatDateTime(e.createdAt)} by {e.createdByName ?? 'System'} (
              {e.sourceKind === 'books'
                ? 'from Books'
                : e.sourceKind === 'csv'
                  ? 'CSV import'
                  : 'typed'}
              )
            </li>
            {e.closedAt && (
              <li>
                Closed short {formatDateTime(e.closedAt)} by {e.closedByName ?? '—'}:{' '}
                {e.closeReason}
                {e.closeNote ? ` — “${e.closeNote}”` : ''}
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
              <th>Tracking</th>
              <th className="num">Expected</th>
              <th className="num">Received</th>
              <th className="num">Open</th>
              <th className="num">Unit cost</th>
            </tr>
          </thead>
          <tbody>
            {e.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>
                  {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                </td>
                <td>
                  {[l.isBatchTracked && 'Batch', l.isExpiryTracked && 'Expiry']
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </td>
                <td className="num">{formatQty(l.expectedQty)}</td>
                <td className="num">{formatQty(l.receivedQty)}</td>
                <td className="num">{formatQty(l.openQty)}</td>
                <td className="num">{formatPaise(l.unitCostPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="wms-card">
        <h2>Receipts</h2>
        {e.grns.length === 0 ? (
          <p className="wms-muted">Nothing received yet.</p>
        ) : (
          <table className="wms-table">
            <thead>
              <tr>
                <th>GRN</th>
                <th>Started</th>
                <th className="num">Units</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {e.grns.map((g) => (
                <tr key={g.id}>
                  <td>
                    <Link to={`/warehouse/inbound/grns/${g.id}`}>{g.grnNo}</Link>
                    {g.isBlind && <span className="wms-muted"> (blind)</span>}
                  </td>
                  <td>{formatDateTime(g.startedAt)}</td>
                  <td className="num">{formatQty(g.receivedQty)}</td>
                  <td>
                    <InboundStatus status={g.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <ConfirmDialog
        open={closing}
        title={`Close ${e.expectationNo} short`}
        message="The open quantity will not be received against this document. Anything that still arrives is received blind and flagged."
        confirmLabel="Close short"
        danger
        reasons={closeReasons}
        onCancel={() => setClosing(false)}
        onConfirm={async (reasonCode) => {
          if (!reasonCode || closeState.isLoading) return;
          const result = await closeShort({ id: e.id, reasonCode });
          if (report(result, 'Expected receipt closed short')) setClosing(false);
        }}
      />
      <Modal
        open={slotOpen}
        title="Unloading slot"
        onClose={() => setSlotOpen(false)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setSlotOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="wms-btn primary"
              disabled={!slot.at || slotState.isLoading}
              onClick={async () => {
                const result = await setSlot({
                  id: e.id,
                  appointmentAt: new Date(slot.at).toISOString(),
                  dock: slot.dock.trim() || undefined,
                });
                if (report(result, 'Slot saved')) setSlotOpen(false);
              }}
            >
              Save slot
            </button>
          </>
        }
      >
        <div className="wms-form-grid">
          <label className="wms-field">
            Date and time
            <input
              type="datetime-local"
              value={slot.at}
              onChange={(ev) => setSlotValue({ ...slot, at: ev.target.value })}
            />
          </label>
          <TextInput
            label="Dock"
            value={slot.dock}
            onChange={(ev) => setSlotValue({ ...slot, dock: ev.target.value })}
          />
        </div>
      </Modal>
    </>
  );
}
