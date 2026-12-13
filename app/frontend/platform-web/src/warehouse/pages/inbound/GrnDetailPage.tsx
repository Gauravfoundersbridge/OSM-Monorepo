import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  fetchGrnLabels,
  useAddGrnLineMutation,
  useGrnActionMutation,
  useGrnQuery,
  useUpdateGrnLineMutation,
} from '../../api/warehouseApi';
import type { GrnDetail, GrnLine } from '../../api/types';
import {
  DateInput,
  ErrorState,
  Modal,
  NumberInput,
  PageHeader,
  Skeleton,
  StatusBadge,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { SkuPicker } from '../inventory/InventoryKit';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { InboundNav, InboundStatus } from './InboundKit';
import { KIND_LABELS } from './inbound-utils';

type Action = 'send-to-qc' | 'excess/approve' | 'excess/reject' | 'post' | 'cancel';

const COUNTING = ['open', 'counting'];

/** GRN record: scan / count, batch and expiry, excess approval, QC, post, labels (spec §6.2). */
export function GrnDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const { data: g, error, refetch, isLoading } = useGrnQuery(id);
  const canReceive = usePermission('wms.inbound.receive');
  const canPost = usePermission('wms.inbound.post_grn');
  const canApprove = usePermission('wms.stock.approve_adjustment');
  const [act, { isLoading: busy }] = useGrnActionMutation();
  const report = useResultToast();
  const toast = useToast();
  const [editing, setEditing] = useState<GrnLine | null>(null);
  const [noteFor, setNoteFor] = useState<'excess/approve' | 'excess/reject' | 'cancel' | null>(
    null,
  );
  const [note, setNote] = useState('');

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !g) return <Skeleton lines={8} />;

  const counting = COUNTING.includes(g.status);
  const problems = g.lines.flatMap((l) => l.problems.map((p) => `${l.skuCode}: ${p}`));
  const received = g.lines.reduce((s, l) => s + l.receivedQty, 0);

  const run = async (action: Action, text?: string): Promise<void> => {
    const result = await act({
      id: g.id,
      action,
      note: action.startsWith('excess') ? text || undefined : undefined,
      reason: action === 'cancel' ? text : undefined,
    });
    const done: Record<Action, string> = {
      'send-to-qc': g.qcRequired ? 'Count complete, sent to QC' : 'Count complete',
      'excess/approve': 'Excess approved',
      'excess/reject': 'Excess rejected: reduce the counted quantity',
      post: 'GRN posted, put-away tasks created',
      cancel: 'GRN cancelled',
    };
    if (report(result, done[action])) setNoteFor(null);
  };

  const labels = async (format: 'html' | 'zpl'): Promise<void> => {
    try {
      const body = await fetchGrnLabels(g.id, format);
      const blob = new Blob([body], { type: format === 'html' ? 'text/html' : 'text/plain' });
      const url = URL.createObjectURL(blob);
      if (format === 'html') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${g.grnNo}-labels.zpl`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader
        title={`GRN ${g.grnNo}`}
        subtitle={
          <>
            {g.expectationId ? (
              <>
                {KIND_LABELS[g.kind] ?? humanise(g.kind)}{' '}
                <Link to={`/warehouse/inbound/expected/${g.expectationId}`}>{g.referenceNo}</Link>
              </>
            ) : (
              'No PO'
            )}{' '}
            · {g.vendorName ?? 'No vendor'} · {g.locationCode} · dock bin {g.receivingBinCode}{' '}
            <InboundStatus status={g.status} />
          </>
        }
        crumbs={[
          { label: 'Inbound' },
          { label: 'Receipts', to: '/warehouse/inbound/grns' },
          { label: g.grnNo },
        ]}
        actions={
          <span className="wms-row-actions">
            {canReceive && counting && (
              <button
                type="button"
                className="wms-btn primary"
                disabled={busy || g.lines.length === 0}
                onClick={() => run('send-to-qc')}
              >
                {g.qcRequired ? 'Complete count & send to QC' : 'Complete count'}
              </button>
            )}
            {canPost && (g.status === 'qc_done' || (counting && !g.qcRequired)) && (
              <button
                type="button"
                className={`wms-btn ${counting ? '' : 'primary'}`}
                disabled={busy || g.lines.length === 0}
                onClick={() => run('post')}
              >
                {counting ? 'Count & post' : 'Post GRN'}
              </button>
            )}
            {g.status === 'qc_pending' && (
              <Link className="wms-btn" to="/warehouse/inbound/qc">
                Open QC queue
              </Link>
            )}
            {g.putawayTasks.length > 0 && (
              <>
                <button type="button" className="wms-btn" onClick={() => labels('html')}>
                  Print labels
                </button>
                <button type="button" className="wms-btn" onClick={() => labels('zpl')}>
                  ZPL
                </button>
              </>
            )}
            {canPost && counting && (
              <button
                type="button"
                className="wms-btn"
                disabled={busy}
                onClick={() => {
                  setNote('');
                  setNoteFor('cancel');
                }}
              >
                Cancel GRN
              </button>
            )}
          </span>
        }
      />
      <InboundNav />
      {g.isBlind && (
        <div className={`wms-banner ${g.blindReason === 'closed_expectation' ? 'warn' : ''}`}>
          {g.blindReason === 'closed_expectation'
            ? 'Blind receipt: the PO was already closed or fully received. Purchasing will review it.'
            : 'Blind receipt: no PO or ASN. Count everything that arrived.'}
        </div>
      )}
      {g.excessStatus === 'pending' && (
        <div className="wms-banner warn" role="status">
          <strong>
            More than {g.tolerancePct ?? 5}% over the PO on{' '}
            {g.lines
              .filter((l) => l.excessQty > 0)
              .map((l) => `${l.skuCode} (+${formatQty(l.excessQty)})`)
              .join(', ')}
            .
          </strong>{' '}
          A Manager must approve before the stock is booked.
          {canApprove && (
            <span className="wms-row-actions">
              <button
                type="button"
                className="wms-btn primary"
                disabled={busy}
                onClick={() => {
                  setNote('');
                  setNoteFor('excess/approve');
                }}
              >
                Approve excess
              </button>
              <button
                type="button"
                className="wms-btn danger"
                disabled={busy}
                onClick={() => {
                  setNote('');
                  setNoteFor('excess/reject');
                }}
              >
                Reject
              </button>
            </span>
          )}
        </div>
      )}
      {g.excessStatus === 'approved' && counting && (
        <div className="wms-banner">
          Excess approved by {g.excessDecidedByName ?? '—'}
          {g.excessNote ? `: “${g.excessNote}”` : ''}. Editing the count needs a new approval.
        </div>
      )}
      {g.excessStatus === 'rejected' && counting && (
        <div className="wms-banner warn">
          Excess rejected by {g.excessDecidedByName ?? '—'}
          {g.excessNote ? `: “${g.excessNote}”` : ''}. Reduce the count to the PO quantity (plus
          tolerance) or return the extra units.
        </div>
      )}
      {counting && problems.length > 0 && (
        <div className="wms-banner warn">
          <strong>Fix before completing the count:</strong>
          <ul className="wms-problems">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {canReceive && counting && <ScanPanel grn={g} />}
      <div className="wms-card">
        <h2>
          Lines <span className="wms-muted">· {formatQty(received)} units</span>
        </h2>
        {g.lines.length === 0 ? (
          <p className="wms-muted">Nothing counted yet. Scan a barcode to start.</p>
        ) : (
          <table className="wms-table">
            <thead>
              <tr>
                <th>#</th>
                <th>SKU</th>
                <th>Batch / expiry</th>
                <th className="num">Expected</th>
                <th className="num">Received</th>
                <th>QC</th>
                <th className="num">Accepted / rejected</th>
                <th>Put-away</th>
                {canReceive && counting && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {g.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.lineNo}</td>
                  <td>
                    {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                    {l.excessQty > 0 && (
                      <div>
                        <StatusBadge
                          status="excess"
                          tone="amber"
                          label={`+${formatQty(l.excessQty)} over tolerance`}
                        />
                      </div>
                    )}
                    {l.weightNeedsReview && (
                      <div className="wms-muted">Weight from sample weigh, needs review</div>
                    )}
                  </td>
                  <td>
                    {l.batchNo ??
                      (l.isBatchTracked ? <span className="wms-short">needed</span> : '—')}
                    {(l.expiresOn || l.isExpiryTracked) && (
                      <div className="wms-muted">
                        exp {l.expiresOn ?? <span className="wms-short">needed</span>}
                      </div>
                    )}
                  </td>
                  <td className="num">{l.expectationLineId ? formatQty(l.expectedQty) : '—'}</td>
                  <td className="num">{formatQty(l.receivedQty)}</td>
                  <td>{l.qcRequired ? <InboundStatus status={l.qcStatus} /> : '—'}</td>
                  <td className="num">
                    {counting ? '—' : `${formatQty(l.acceptedQty)} / ${formatQty(l.rejectedQty)}`}
                  </td>
                  <td>{humanise(l.putawayStatus)}</td>
                  {canReceive && counting && (
                    <td>
                      <button type="button" className="wms-btn small" onClick={() => setEditing(l)}>
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {g.qcChecks.length > 0 && (
        <div className="wms-card">
          <h2>QC results</h2>
          <table className="wms-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Outcome</th>
                <th className="num">Accepted</th>
                <th className="num">Rejected</th>
                <th>Reason</th>
                <th>Checked</th>
              </tr>
            </thead>
            <tbody>
              {g.qcChecks.map((q) => (
                <tr key={q.id}>
                  <td>{g.lines.find((l) => l.id === q.grnLineId)?.skuCode}</td>
                  <td>
                    <InboundStatus status={q.outcome} />
                  </td>
                  <td className="num">{formatQty(q.acceptedQty)}</td>
                  <td className="num">{formatQty(q.rejectedQty)}</td>
                  <td>
                    {q.reasonCode ? humanise(q.reasonCode) : '—'}
                    {q.photoFileIds.length > 0 && (
                      <div className="wms-muted">{q.photoFileIds.length} photo(s)</div>
                    )}
                    {q.batchHoldId && <div className="wms-muted">Batch put on hold</div>}
                  </td>
                  <td>
                    {formatDateTime(q.checkedAt)}
                    <div className="wms-muted">{q.checkedByName ?? '—'}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {g.putawayTasks.length > 0 && (
        <div className="wms-card">
          <h2>Put-away tasks</h2>
          <table className="wms-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>SKU</th>
                <th className="num">Done</th>
                <th>Suggested bin</th>
                <th>Assigned</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {g.putawayTasks.map((t) => (
                <tr key={t.id}>
                  <td>
                    <Link to={`/warehouse/inbound/putaway?q=${t.taskNo}`}>{t.taskNo}</Link>
                    <div className="wms-muted">{t.labelNo}</div>
                  </td>
                  <td>{g.lines.find((l) => l.id === t.grnLineId)?.skuCode}</td>
                  <td className="num">
                    {formatQty(t.qtyDone)} / {formatQty(t.qty)}
                  </td>
                  <td>{t.suggestedBinCode ?? '—'}</td>
                  <td>{t.assignedToName ?? '—'}</td>
                  <td>
                    <InboundStatus status={t.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="wms-card">
        <h2>Trail</h2>
        <ul className="wms-trail">
          <li>
            Started {formatDateTime(g.startedAt)} by {g.receivedByName ?? '—'}
            {g.vehicleNo ? ` · vehicle ${g.vehicleNo}` : ''}
            {g.docketNo ? ` · docket ${g.docketNo}` : ''}
          </li>
          {g.completedAt && <li>Count completed {formatDateTime(g.completedAt)}</li>}
          {g.postedAt && (
            <li>
              Posted {formatDateTime(g.postedAt)} by {g.postedByName ?? '—'}
            </li>
          )}
          {g.putawayCompletedAt && <li>Put away {formatDateTime(g.putawayCompletedAt)}</li>}
          {g.cancelledReason && <li>Cancelled: {g.cancelledReason}</li>}
        </ul>
      </div>
      {editing && <EditLineModal grn={g} line={editing} onClose={() => setEditing(null)} />}
      <Modal
        open={noteFor !== null}
        title={
          noteFor === 'cancel'
            ? `Cancel ${g.grnNo}`
            : noteFor === 'excess/approve'
              ? 'Approve excess'
              : 'Reject excess'
        }
        onClose={() => setNoteFor(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setNoteFor(null)}>
              Back
            </button>
            <button
              type="button"
              className={`wms-btn ${noteFor === 'excess/approve' ? 'primary' : 'danger'}`}
              disabled={busy || (noteFor === 'cancel' && !note.trim())}
              onClick={() => noteFor && run(noteFor, note.trim())}
            >
              {noteFor === 'cancel'
                ? 'Cancel GRN'
                : noteFor === 'excess/approve'
                  ? 'Approve'
                  : 'Reject'}
            </button>
          </>
        }
      >
        <TextInput
          label={noteFor === 'cancel' ? 'Reason' : 'Note (optional)'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Modal>
    </>
  );
}

/** Scan a unit / case / inner barcode, or pick a SKU and type the units. */
function ScanPanel({ grn }: { grn: GrnDetail }): JSX.Element {
  const [add, { isLoading }] = useAddGrnLineMutation();
  const report = useResultToast();
  const [barcode, setBarcode] = useState('');
  const [scans, setScans] = useState('1');
  const [manual, setManual] = useState(false);
  const [sku, setSku] = useState({ id: '', qty: '', batchNo: '', expiresOn: '' });
  const [last, setLast] = useState<string | null>(null);

  const scan = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const code = barcode.trim();
    if (!code) return;
    const result = await add({ id: grn.id, barcode: code, qty: Number(scans) || 1 });
    if ('data' in result && result.data) {
      setLast(`${result.data.skuCode ?? code}: +${formatQty(result.data.unitsAdded)} units`);
      setBarcode('');
      setScans('1');
    } else report(result, '');
    document.getElementById('grn-scan')?.focus();
  };

  const addSku = async (): Promise<void> => {
    if (!sku.id || !(Number(sku.qty) > 0)) return;
    const result = await add({
      id: grn.id,
      skuId: sku.id,
      qty: Number(sku.qty),
      batchNo: sku.batchNo.trim() || undefined,
      expiresOn: sku.expiresOn || undefined,
    });
    if (report(result, 'Units added')) setSku({ id: '', qty: '', batchNo: '', expiresOn: '' });
  };

  return (
    <div className="wms-card">
      <h2>Scan</h2>
      <form className="wms-scan" onSubmit={scan}>
        <TextInput
          id="grn-scan"
          label="Barcode"
          hint="Unit, inner or case barcode. Case barcodes count every unit in the case."
          autoFocus
          autoComplete="off"
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
        />
        <NumberInput
          label="Times scanned"
          value={scans}
          onChange={(e) => setScans(e.target.value)}
        />
        <button type="submit" className="wms-btn primary" disabled={isLoading || !barcode.trim()}>
          Add
        </button>
      </form>
      {last && (
        <p className="wms-muted" role="status">
          Last scan {last}
        </p>
      )}
      <button type="button" className="wms-link" onClick={() => setManual(!manual)}>
        {manual ? 'Hide manual entry' : 'No barcode? Pick the SKU'}
      </button>
      {manual && (
        <div className="wms-form-grid four">
          <SkuPicker value={sku.id} onChange={(id) => setSku({ ...sku, id })} />
          <NumberInput
            label="Units"
            value={sku.qty}
            onChange={(e) => setSku({ ...sku, qty: e.target.value })}
          />
          <TextInput
            label="Batch"
            value={sku.batchNo}
            onChange={(e) => setSku({ ...sku, batchNo: e.target.value })}
          />
          <DateInput
            label="Expiry"
            value={sku.expiresOn}
            onChange={(e) => setSku({ ...sku, expiresOn: e.target.value })}
          />
          <button
            type="button"
            className="wms-btn"
            disabled={isLoading || !sku.id || !(Number(sku.qty) > 0)}
            onClick={addSku}
          >
            Add units
          </button>
        </div>
      )}
    </div>
  );
}

/** Correct a counted line: quantity, batch, dates, sample weight. */
function EditLineModal({
  grn,
  line,
  onClose,
}: {
  grn: GrnDetail;
  line: GrnLine;
  onClose: () => void;
}): JSX.Element {
  const [update, { isLoading }] = useUpdateGrnLineMutation();
  const report = useResultToast();
  const [form, setForm] = useState({
    receivedQty: String(line.receivedQty),
    batchNo: line.batchNo ?? '',
    expiresOn: line.expiresOn ?? '',
    manufacturedOn: line.manufacturedOn ?? '',
    unitWeightG: line.unitWeightG ? String(line.unitWeightG) : '',
  });
  const qtyInvalid = !/^\d+(\.\d{1,3})?$/.test(form.receivedQty);
  return (
    <Modal
      open
      title={`Line ${line.lineNo}: ${line.skuCode}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={isLoading || qtyInvalid}
            onClick={async () => {
              const result = await update({
                id: grn.id,
                lineId: line.id,
                receivedQty: Number(form.receivedQty),
                batchNo: form.batchNo.trim() || undefined,
                expiresOn: form.expiresOn || undefined,
                manufacturedOn: form.manufacturedOn || undefined,
                unitWeightG: form.unitWeightG ? Number(form.unitWeightG) : undefined,
              });
              if (report(result, 'Line updated')) onClose();
            }}
          >
            Save line
          </button>
        </>
      }
    >
      <div className="wms-form-grid">
        <NumberInput
          label="Received units"
          value={form.receivedQty}
          error={qtyInvalid ? 'Units, up to 3 decimals.' : undefined}
          onChange={(e) => setForm({ ...form, receivedQty: e.target.value })}
        />
        <TextInput
          label="Batch"
          hint={line.isBatchTracked ? 'Required for this SKU.' : undefined}
          value={form.batchNo}
          onChange={(e) => setForm({ ...form, batchNo: e.target.value })}
        />
        <DateInput
          label="Expiry"
          hint={line.isExpiryTracked ? 'Required for this SKU.' : undefined}
          value={form.expiresOn}
          onChange={(e) => setForm({ ...form, expiresOn: e.target.value })}
        />
        <DateInput
          label="Manufactured"
          value={form.manufacturedOn}
          onChange={(e) => setForm({ ...form, manufacturedOn: e.target.value })}
        />
        <NumberInput
          label="Sample unit weight (g)"
          hint={
            line.skuWeightG
              ? `Catalogue weight ${line.skuWeightG} g.`
              : 'The SKU has no weight yet; this fills it in for review.'
          }
          value={form.unitWeightG}
          onChange={(e) => setForm({ ...form, unitWeightG: e.target.value })}
        />
      </div>
    </Modal>
  );
}
