import { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  useCancelKittingOrderMutation,
  useExecuteKittingOrderMutation,
  useKittingOrderQuery,
} from '../../api/warehouseApi';
import {
  ErrorState,
  PageHeader,
  Skeleton,
  StatusBadge,
  usePermission,
  useToast,
} from '../../components';
import { clientEventId } from '../inbound/inbound-utils';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { ActionError, P9Status, ReasonDialog } from '../P9Kit';
import { formatDate } from '../p9-utils';

/**
 * Kitting order record: components required against what is available, the planned FEFO lines
 * (draft) or the posted lines (completed), and Execute / Cancel.
 */
export function KittingDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const toast = useToast();
  const canExecute = usePermission('wms.kitting.execute');
  const { data: o, error, refetch, isLoading } = useKittingOrderQuery(id);
  const [execute, { isLoading: executing }] = useExecuteKittingOrderMutation();
  const [cancel, { isLoading: cancelling }] = useCancelKittingOrderMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !o) return <Skeleton lines={6} />;

  const short = o.components.some((c) => c.short);
  const showCost = o.totalCostPaise !== undefined || o.labourCostPaise !== undefined;

  const doExecute = async (): Promise<void> => {
    const result = await execute({ id: o.id, clientEventId: clientEventId('kit-execute') });
    const err = resultError(result);
    setFailure(err);
    if (!err)
      toast(
        `${o.orderNo}: ${formatQty(o.qty)} ${o.kind === 'build' ? 'built' : 'broken'}`,
        'success',
      );
  };

  const doCancel = async (reason: string): Promise<void> => {
    const result = await cancel({ id: o.id, ...(reason ? { reason } : {}) });
    const err = resultError(result);
    setFailure(err);
    if (!err) {
      setCancelOpen(false);
      toast(`${o.orderNo} cancelled`, 'success');
    }
  };

  return (
    <>
      <PageHeader
        title={`Kitting ${o.orderNo}`}
        subtitle={
          <>
            {o.kind === 'build' ? 'Build' : 'Break'} {formatQty(o.qty)} × {o.bundleSkuCode} ·{' '}
            {o.locationCode} <P9Status status={o.status} />
          </>
        }
        crumbs={[{ label: 'Kitting', to: '/warehouse/kitting' }, { label: o.orderNo }]}
        actions={
          canExecute &&
          o.status === 'draft' && (
            <>
              <button
                type="button"
                className="wms-btn danger"
                disabled={cancelling}
                onClick={() => setCancelOpen(true)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wms-btn primary"
                disabled={executing}
                onClick={() => void doExecute()}
              >
                Execute
              </button>
            </>
          )
        }
      />
      {failure && <ActionError message={failure} />}
      {o.status === 'draft' && short && (
        <div className="wms-banner warn" role="status">
          <strong>Components short.</strong> Not enough component stock for {formatQty(o.qty)}{' '}
          kit(s).
        </div>
      )}
      <div className="wms-card">
        <dl className="wms-dl">
          <dt>Bundle</dt>
          <dd>
            {o.bundleSkuCode} <span className="wms-muted">{o.bundleSkuName}</span>
          </dd>
          {o.kind === 'break' && (
            <>
              <dt>Source bin</dt>
              <dd>{o.sourceBinCode ?? '—'}</dd>
            </>
          )}
          <dt>Output bin</dt>
          <dd>{o.outputBinCode ?? '—'}</dd>
          {o.outputBatchNo && (
            <>
              <dt>Output batch</dt>
              <dd>
                {o.outputBatchNo}
                {o.outputExpiresOn ? ` · expires ${formatDate(o.outputExpiresOn)}` : ''}
              </dd>
            </>
          )}
          {showCost && (
            <>
              <dt>Labour per kit</dt>
              <dd>{formatPaise(o.labourCostPaise)}</dd>
              <dt>Unit cost · total</dt>
              <dd>
                {formatPaise(o.unitCostPaise)} · {formatPaise(o.totalCostPaise)}
              </dd>
            </>
          )}
          <dt>Executed</dt>
          <dd>
            {o.executedAt
              ? `${formatDateTime(o.executedAt)}${o.executedByName ? ` by ${o.executedByName}` : ''}`
              : 'Not yet'}
          </dd>
          {o.note && (
            <>
              <dt>Note</dt>
              <dd>{o.note}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="wms-card">
        <h2>Components</h2>
        <table className="wms-table" aria-label="Components">
          <thead>
            <tr>
              <th>Component</th>
              <th className="num">Per kit</th>
              <th className="num">Required</th>
              <th className="num">Available</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {o.components.map((c) => (
              <tr key={c.skuId}>
                <td>
                  {c.skuCode} <span className="wms-muted">{c.skuName}</span>
                </td>
                <td className="num">{formatQty(c.perKit)}</td>
                <td className="num">{formatQty(c.requiredQty)}</td>
                <td className="num">{formatQty(c.availableQty)}</td>
                <td>
                  {c.short ? (
                    <StatusBadge status="short" tone="red" label="Short" />
                  ) : (
                    <StatusBadge status="ok" tone="green" label="OK" />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="wms-card">
        <h2>{o.status === 'completed' ? 'Posted lines' : 'Planned lines (FEFO)'}</h2>
        {o.lines.length === 0 ? (
          <p className="wms-muted">No lines.</p>
        ) : (
          <table className="wms-table" aria-label="Kitting lines">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                <th>From bin</th>
                <th>To bin</th>
                <th className="num">Qty</th>
                {showCost && <th className="num">Unit cost</th>}
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l, i) => (
                <tr key={l.id ?? `${l.componentSkuId}-${l.batchId ?? ''}-${i}`}>
                  <td>{l.skuCode}</td>
                  <td>
                    {l.batchNo ?? '—'}
                    {l.expiresOn && <div className="wms-muted">exp {l.expiresOn}</div>}
                  </td>
                  <td>{l.fromBinCode ?? '—'}</td>
                  <td>{l.toBinCode ?? '—'}</td>
                  <td className="num">{formatQty(l.qty)}</td>
                  {showCost && <td className="num">{formatPaise(l.unitCostPaise)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {cancelOpen && (
        <ReasonDialog
          title={`Cancel ${o.orderNo}`}
          confirmLabel="Cancel order"
          danger
          optional
          busy={cancelling}
          failure={failure}
          onConfirm={(reason) => void doCancel(reason)}
          onClose={() => setCancelOpen(false)}
        />
      )}
    </>
  );
}
