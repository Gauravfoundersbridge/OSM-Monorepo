import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { TransferDetail, TransferResolution } from '../../api/types';
import {
  openStoredFile,
  useApproveTransferMutation,
  useCancelTransferMutation,
  useDisputeTransferMutation,
  usePickTransferMutation,
  useResolveTransferMutation,
  useTransferQuery,
} from '../../api/warehouseApi';
import {
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { BinPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { ActionError, ReasonDialog } from '../P9Kit';
import { formatDate, P9_LABELS } from '../p9-utils';
import { DispatchForm, ReceiveForm } from './TransferForms';
import { TransfersNav, TransferStatus } from './TransfersKit';

/**
 * STN record (spec §7.8): approve (above the source's value threshold needs a transfer
 * approver), pick, dispatch with vehicle (challan and e-way bill come back from Books), receive
 * per line at the destination, dispute a short receipt and resolve it, or cancel before dispatch.
 */
export function TransferDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const toast = useToast();
  const canCreate = usePermission('wms.transfers.create');
  const canApprove = usePermission('wms.transfers.approve');
  const canDispatch = usePermission('wms.transfers.dispatch');
  const canReceive = usePermission('wms.transfers.receive');
  const { data: t, error, refetch, isLoading } = useTransferQuery(id);
  const [approve, { isLoading: approving }] = useApproveTransferMutation();
  const [pick, { isLoading: picking }] = usePickTransferMutation();
  const [cancel, { isLoading: cancelling }] = useCancelTransferMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'cancel' | 'dispute' | null>(null);
  const [dispute, { isLoading: disputing }] = useDisputeTransferMutation();

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !t) return <Skeleton lines={6} />;

  const run = async (
    action: () => Promise<{ error?: unknown } | { data: unknown }>,
    done: string,
  ): Promise<boolean> => {
    const err = resultError(await action());
    setFailure(err);
    if (!err) toast(done, 'success');
    return !err;
  };

  const cancellable = ['draft', 'approved', 'picking'].includes(t.status);
  const canApproveThis = canApprove || (canCreate && !t.approvalRequired);

  return (
    <>
      <PageHeader
        title={`STN ${t.stnNo}`}
        subtitle={
          <>
            {t.fromLocationCode} → {t.toLocationCode} · created {formatDateTime(t.createdAt)}
            {t.createdByName ? ` by ${t.createdByName}` : ''} <TransferStatus transfer={t} />
          </>
        }
        crumbs={[
          { label: 'Transfers' },
          { label: 'STNs', to: '/warehouse/transfers' },
          { label: t.stnNo },
        ]}
        actions={
          <>
            {t.status === 'draft' && (canCreate || canApprove) && (
              <button
                type="button"
                className="wms-btn primary"
                disabled={approving}
                onClick={() => void run(() => approve({ id: t.id }), `${t.stnNo} approved`)}
              >
                Approve
              </button>
            )}
            {t.status === 'draft' && canCreate && (
              <Link className="wms-btn" to={`/warehouse/transfers/${t.id}/edit`}>
                Edit
              </Link>
            )}
            {t.status === 'approved' && canDispatch && (
              <button
                type="button"
                className="wms-btn"
                disabled={picking}
                onClick={() =>
                  void run(() => pick(t.id), `${t.stnNo}: stock allocated for picking`)
                }
              >
                Pick
              </button>
            )}
            {t.challanFileId && (
              <button
                type="button"
                className="wms-btn"
                onClick={() => void openStoredFile(t.challanFileId!)}
              >
                Download challan
              </button>
            )}
            {t.status === 'received' && canReceive && (
              <button type="button" className="wms-btn" onClick={() => setDialog('dispute')}>
                Raise dispute
              </button>
            )}
            {cancellable && canCreate && (
              <button
                type="button"
                className="wms-btn danger"
                disabled={cancelling}
                onClick={() => setDialog('cancel')}
              >
                Cancel STN
              </button>
            )}
          </>
        }
      />
      <TransfersNav />
      {failure && <ActionError message={failure} />}
      {t.status === 'draft' && t.approvalRequired && (
        <div className="wms-banner warn" role="status">
          <strong>Approval required.</strong> The value is above this warehouse’s transfer
          threshold, so a transfer approver must approve it.
          {!canApproveThis && ' You can’t approve it yourself.'}
        </div>
      )}
      {t.overdue && (
        <div className="wms-banner error" role="alert">
          <strong>Overdue in transit.</strong> Expected by {formatDate(t.expectedArrivalOn)}; still
          not received.
        </div>
      )}
      <Summary transfer={t} />
      {(t.status === 'approved' || t.status === 'picking') && canDispatch && (
        <DispatchForm transfer={t} />
      )}
      {t.status === 'in_transit' && canReceive && <ReceiveForm transfer={t} />}
      {t.status === 'disputed' && canApprove && <ResolveForm transfer={t} />}
      <LinesTable transfer={t} />
      <History transfer={t} />
      {dialog === 'cancel' && (
        <ReasonDialog
          title={`Cancel ${t.stnNo}`}
          message="Any picked stock is released back at the source."
          confirmLabel="Cancel STN"
          danger
          busy={cancelling}
          failure={failure}
          onConfirm={(reason) =>
            void run(() => cancel({ id: t.id, reason }), `${t.stnNo} cancelled`).then(
              (ok) => ok && setDialog(null),
            )
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'dispute' && (
        <DisputeDialog
          stnNo={t.stnNo}
          busy={disputing}
          failure={failure}
          onConfirm={(reason, note) =>
            void run(
              () => dispute({ id: t.id, reason, ...(note ? { note } : {}) }),
              `${t.stnNo} disputed`,
            ).then((ok) => ok && setDialog(null))
          }
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function Summary({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  return (
    <div className="wms-grid">
      <div className="wms-card">
        <h2>Transfer</h2>
        <dl className="wms-dl">
          <dt>From</dt>
          <dd>{t.fromLocationCode}</dd>
          <dt>To</dt>
          <dd>
            {t.toLocationCode}
            {t.toLocationKind === 'owned_not_controlled' && ' (owned, not controlled)'}
          </dd>
          <dt>Lines · units</dt>
          <dd>
            {formatQty(t.lineCount)} · {formatQty(t.unitCount)}
          </dd>
          {t.valuePaise !== undefined && (
            <>
              <dt>Value</dt>
              <dd>{formatPaise(t.valuePaise)}</dd>
            </>
          )}
          <dt>Expected</dt>
          <dd>
            {t.expectedDays} day(s) in transit · arrival {formatDate(t.expectedArrivalOn)}
          </dd>
          <dt>Approved</dt>
          <dd>
            {t.approvedAt
              ? `${formatDateTime(t.approvedAt)}${t.approvedByName ? ` by ${t.approvedByName}` : ''}`
              : t.approvalRequired
                ? 'Needs a transfer approver'
                : 'Not yet'}
          </dd>
          {t.notes && (
            <>
              <dt>Notes</dt>
              <dd>{t.notes}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="wms-card">
        <h2>Dispatch and receipt</h2>
        <dl className="wms-dl">
          <dt>Challan</dt>
          <dd>{t.challanNo ?? '—'}</dd>
          <dt>E-way bill</dt>
          <dd>{t.ewayBillNo ?? '—'}</dd>
          <dt>Vehicle</dt>
          <dd>
            {t.vehicleNo ?? '—'}
            {t.transporterName ? ` · ${t.transporterName}` : ''}
          </dd>
          <dt>Dispatched</dt>
          <dd>
            {t.dispatchedAt
              ? `${formatDateTime(t.dispatchedAt)} · ${formatQty(t.dispatchedUnits)} unit(s)`
              : 'Not yet'}
          </dd>
          <dt>Received</dt>
          <dd>
            {t.receivedAt
              ? `${formatDateTime(t.receivedAt)} · ${formatQty(t.receivedUnits)} unit(s)`
              : 'Not yet'}
            {t.grnId && (
              <>
                {' · '}
                <Link to={`/warehouse/inbound/grns/${t.grnId}`}>{t.grnNo}</Link>
              </>
            )}
          </dd>
          {t.discrepancyUnits !== 0 && t.receivedAt && (
            <>
              <dt>Discrepancy</dt>
              <dd>{formatQty(t.discrepancyUnits)} unit(s)</dd>
            </>
          )}
          {t.disputeReason && (
            <>
              <dt>Dispute</dt>
              <dd>
                {t.disputeReason}
                {t.disputeNote ? ` — ${t.disputeNote}` : ''}
              </dd>
            </>
          )}
          {t.resolution && (
            <>
              <dt>Resolution</dt>
              <dd>
                {P9_LABELS[t.resolution]} · {formatDateTime(t.resolvedAt)}
              </dd>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}

function LinesTable({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  const showCost = t.lines.some((l) => l.unitCostPaise !== undefined);
  return (
    <div className="wms-card">
      <h2>Lines</h2>
      <table className="wms-table" aria-label="STN lines">
        <thead>
          <tr>
            <th>SKU</th>
            <th>Batch</th>
            <th className="num">Qty</th>
            <th className="num">Dispatched</th>
            <th className="num">Received</th>
            {showCost && <th className="num">Unit cost</th>}
            <th>Picked from</th>
          </tr>
        </thead>
        <tbody>
          {t.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.skuCode} <span className="wms-muted">{l.skuName}</span>
              </td>
              <td>{l.batchNo ?? 'Any (FEFO)'}</td>
              <td className="num">{formatQty(l.qty)}</td>
              <td className="num">{formatQty(l.dispatchedQty)}</td>
              <td className="num">{formatQty(l.receivedQty)}</td>
              {showCost && <td className="num">{formatPaise(l.unitCostPaise)}</td>}
              <td>
                {l.picks.length === 0 ? (
                  <span className="wms-muted">—</span>
                ) : (
                  <ul className="wms-trail">
                    {l.picks.map((p) => (
                      <li key={p.id}>
                        {p.binCode} · {formatQty(p.qty)}
                        {p.batchNo ? ` · ${p.batchNo}` : ''}
                        {p.expiresOn ? ` (exp ${p.expiresOn})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function History({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  if (!t.history.length) return <></>;
  return (
    <div className="wms-card">
      <h2>History</h2>
      <ul className="wms-trail" aria-label="History">
        {t.history.map((h, i) => (
          <li key={`${h.action}-${i}`}>
            {formatDateTime(h.occurredAt)} · {humanise(h.action)}
            {h.actorName ? ` by ${h.actorName}` : ''}
            {h.reason ? ` — ${h.reason}` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DisputeDialog({
  stnNo,
  busy,
  failure,
  onConfirm,
  onClose,
}: {
  stnNo: string;
  busy: boolean;
  failure: string | null;
  onConfirm: (reason: string, note: string) => void;
  onClose: () => void;
}): JSX.Element {
  return (
    <ReasonDialog
      title={`Dispute ${stnNo}`}
      message="Raise a dispute when what arrived does not match what was dispatched. An approver then resolves it."
      confirmLabel="Raise dispute"
      danger
      busy={busy}
      failure={failure}
      onConfirm={(reason) => onConfirm(reason, '')}
      onClose={onClose}
    />
  );
}

/** Resolve a dispute: lost in transit (adjusted at the source) or found at the destination. */
function ResolveForm({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  const toast = useToast();
  const [resolve, { isLoading }] = useResolveTransferMutation();
  const [resolution, setResolution] = useState<TransferResolution | ''>('');
  const [binId, setBinId] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const needsBin = resolution === 'found_at_destination' && t.toLocationKind === 'warehouse';

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!resolution) return;
    const result = await resolve({
      id: t.id,
      resolution,
      ...(needsBin && binId ? { binId } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err) toast(`${t.stnNo} resolved and closed`, 'success');
  };

  return (
    <form className="wms-card" onSubmit={submit} aria-label="Resolve dispute">
      <h2>Resolve dispute</h2>
      <p className="wms-muted">
        {formatQty(t.discrepancyUnits)} unit(s) did not arrive. Lost in transit books an adjustment
        at the source; found at destination books them into a bin there.
      </p>
      {failure && <ActionError message={failure} />}
      <div className="wms-form-grid three">
        <Select
          label="Resolution"
          value={resolution}
          placeholder="Choose…"
          options={[
            { value: 'lost_in_transit', label: 'Lost in transit' },
            { value: 'found_at_destination', label: 'Found at destination' },
          ]}
          onChange={(e) => setResolution(e.target.value as TransferResolution)}
        />
        {needsBin && (
          <BinPicker
            locationId={t.toLocationId}
            label="Put found stock in bin"
            value={binId}
            onChange={(id) => setBinId(id)}
          />
        )}
        <TextInput
          label="Note (optional)"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="wms-form-actions">
        <button
          type="submit"
          className="wms-btn primary"
          disabled={!resolution || (needsBin && !binId) || isLoading}
        >
          Resolve
        </button>
      </div>
    </form>
  );
}
