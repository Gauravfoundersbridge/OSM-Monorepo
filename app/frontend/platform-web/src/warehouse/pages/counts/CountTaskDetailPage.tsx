import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CountTaskDetail } from '../../api/types';
import {
  useCancelCountTaskMutation,
  useClaimCountTaskMutation,
  useCountTaskQuery,
  useReleaseCountTaskMutation,
  useSubmitCountMutation,
} from '../../api/warehouseApi';
import {
  Checkbox,
  ErrorState,
  NumberInput,
  PageHeader,
  Skeleton,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { clientEventId } from '../inbound/inbound-utils';
import { SkuPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { ActionError, P9Status, ReasonDialog } from '../P9Kit';
import { formatPct, P9_LABELS } from '../p9-utils';
import { signed } from './counts-utils';
import { BlindNote, CountsNav, VarianceActions } from './CountsKit';

/**
 * Count task record (spec §7.7). Before submit: claim it and enter what is in the bin (expected
 * quantities stay hidden on a blind count). After submit: the lines with their variances;
 * pending ones are approved or rejected here or on the Variances screen.
 */
export function CountTaskDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const toast = useToast();
  const canExecute = usePermission('wms.counts.execute');
  const canManage = usePermission('wms.counts.manage');
  const { data: t, error, refetch, isLoading } = useCountTaskQuery(id);
  const [claim, { isLoading: claiming }] = useClaimCountTaskMutation();
  const [release, { isLoading: releasing }] = useReleaseCountTaskMutation();
  const [cancel, { isLoading: cancelling }] = useCancelCountTaskMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !t) return <Skeleton lines={6} />;

  const counting = t.status === 'open' || t.status === 'in_progress';

  const run = async (
    action: () => Promise<{ error?: unknown } | { data: unknown }>,
    done: string,
  ): Promise<void> => {
    const err = resultError(await action());
    setFailure(err);
    if (!err) toast(done, 'success');
  };

  return (
    <>
      <PageHeader
        title={`Count ${t.taskNo} · bin ${t.binCode}`}
        subtitle={
          <>
            {t.locationCode} · {t.zoneCode} · {t.blind ? 'Blind count' : 'Informed count'} ·
            tolerance {formatPct(t.tolerancePct)} <P9Status status={t.status} />
          </>
        }
        crumbs={[
          { label: 'Counts' },
          { label: 'Count tasks', to: '/warehouse/counts/tasks' },
          { label: t.taskNo },
        ]}
        actions={
          <>
            {canExecute && t.status === 'open' && (
              <button
                type="button"
                className="wms-btn primary"
                disabled={claiming}
                onClick={() => void run(() => claim(t.id), `${t.taskNo} is yours to count`)}
              >
                Claim
              </button>
            )}
            {canExecute && t.status === 'in_progress' && (
              <button
                type="button"
                className="wms-btn"
                disabled={releasing}
                onClick={() => void run(() => release(t.id), `${t.taskNo} released`)}
              >
                Release
              </button>
            )}
            {canManage && counting && (
              <button
                type="button"
                className="wms-btn danger"
                disabled={cancelling}
                onClick={() => setCancelOpen(true)}
              >
                Cancel task
              </button>
            )}
          </>
        }
      />
      <CountsNav />
      {failure && <ActionError message={failure} />}
      <div className="wms-card">
        <dl className="wms-dl">
          <dt>Source</dt>
          <dd>
            {t.planId ? (
              <Link to={`/warehouse/counts/plans/${t.planId}`}>
                {t.planName ?? t.planNo ?? 'Plan'}
              </Link>
            ) : (
              (P9_LABELS[t.source] ?? 'Manual')
            )}
            {t.sourceRef ? ` · ${t.sourceRef}` : ''}
          </dd>
          {t.recountOf && (
            <>
              <dt>Recount of</dt>
              <dd>
                <Link to={`/warehouse/counts/tasks/${t.recountOf}`}>{t.recountOfNo}</Link>
              </dd>
            </>
          )}
          {t.recountTaskId && (
            <>
              <dt>Recount</dt>
              <dd>
                <Link to={`/warehouse/counts/tasks/${t.recountTaskId}`}>Open the recount</Link> (by
                a different counter)
              </dd>
            </>
          )}
          <dt>Counter</dt>
          <dd>{t.countedByName ?? t.assignedToName ?? 'Unassigned'}</dd>
          <dt>Submitted</dt>
          <dd>{formatDateTime(t.submittedAt)}</dd>
          <dt>Completed</dt>
          <dd>{formatDateTime(t.completedAt)}</dd>
          {t.note && (
            <>
              <dt>Note</dt>
              <dd>{t.note}</dd>
            </>
          )}
        </dl>
      </div>
      {counting && canExecute && <CountEntry task={t} />}
      {counting && !canExecute && <ExpectedTable task={t} />}
      {!counting && <LinesTable task={t} />}
      {cancelOpen && (
        <ReasonDialog
          title={`Cancel ${t.taskNo}`}
          confirmLabel="Cancel task"
          danger
          busy={cancelling}
          failure={failure}
          onConfirm={(reason) =>
            void cancel({ id: t.id, reason }).then((r) => {
              const err = resultError(r);
              setFailure(err);
              if (!err) setCancelOpen(false);
            })
          }
          onClose={() => setCancelOpen(false)}
        />
      )}
    </>
  );
}

function ExpectedTable({ task }: { task: CountTaskDetail }): JSX.Element {
  return (
    <div className="wms-card">
      <h2>In this bin</h2>
      <BlindNote hidden={task.expectedHidden} />
      <table className="wms-table" aria-label="Expected stock">
        <thead>
          <tr>
            <th>SKU</th>
            <th>Batch</th>
            <th className="num">Expected</th>
          </tr>
        </thead>
        <tbody>
          {task.expected.map((e) => (
            <tr key={`${e.skuId}-${e.batchId ?? ''}`}>
              <td>
                {e.skuCode} <span className="wms-muted">{e.skuName}</span>
              </td>
              <td>{e.batchNo ?? '—'}</td>
              <td className="num">
                {task.expectedHidden || e.expectedQty === null
                  ? 'Hidden'
                  : formatQty(e.expectedQty)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface EntryLine {
  key: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expectedQty: number | null;
  counted: string;
  extra: boolean;
}

/** Desk count entry: one quantity per expected position, plus anything else found in the bin. */
function CountEntry({ task }: { task: CountTaskDetail }): JSX.Element {
  const toast = useToast();
  const [submit, { isLoading }] = useSubmitCountMutation();
  const [lines, setLines] = useState<EntryLine[]>(() =>
    task.expected.map((e) => ({
      key: `${e.skuId}-${e.batchId ?? ''}`,
      skuId: e.skuId,
      skuCode: e.skuCode,
      skuName: e.skuName,
      batchId: e.batchId,
      batchNo: e.batchNo,
      expectedQty: e.expectedQty,
      counted: '',
      extra: false,
    })),
  );
  const [emptyBin, setEmptyBin] = useState(false);
  const [note, setNote] = useState('');
  const [extraSku, setExtraSku] = useState('');
  const [extraCode, setExtraCode] = useState('');
  const [extraBatch, setExtraBatch] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const hidden = task.expectedHidden;

  const setCounted = (key: string, counted: string): void =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, counted } : l)));

  const addExtra = (): void => {
    if (!extraSku) return;
    const key = `${extraSku}-new-${extraBatch}`;
    if (!lines.some((l) => l.key === key))
      setLines((all) => [
        ...all,
        {
          key,
          skuId: extraSku,
          skuCode: extraCode || extraSku.slice(0, 8),
          skuName: '',
          batchId: null,
          batchNo: extraBatch.trim() || null,
          expectedQty: null,
          counted: '',
          extra: true,
        },
      ]);
    setExtraSku('');
    setExtraBatch('');
  };

  const invalid = lines.some(
    (l) => l.counted !== '' && (!Number.isInteger(Number(l.counted)) || Number(l.counted) < 0),
  );
  const missing = !emptyBin && lines.some((l) => l.counted === '');
  const ready = !invalid && !missing && (emptyBin || lines.length > 0);

  const doSubmit = async (): Promise<void> => {
    const result = await submit({
      id: task.id,
      lines: emptyBin
        ? []
        : lines.map((l) => ({
            skuId: l.skuId,
            ...(l.batchId ? { batchId: l.batchId } : {}),
            ...(!l.batchId && l.batchNo ? { batchNo: l.batchNo } : {}),
            countedQty: Number(l.counted),
          })),
      ...(emptyBin ? { emptyBin: true } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      clientEventId: clientEventId('count-submit'),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      const d = result.data;
      toast(
        d.recountTaskId
          ? 'Submitted. A variance was over tolerance, so a recount by someone else was created.'
          : d.status === 'completed'
            ? 'Submitted: no variances to approve.'
            : 'Submitted. Variances are waiting for approval.',
        'success',
      );
    }
  };

  return (
    <div className="wms-card">
      <h2>Count entry</h2>
      <BlindNote hidden={hidden} />
      {failure && <ActionError message={failure} />}
      <Checkbox
        label="The bin is empty"
        checked={emptyBin}
        onChange={(e) => setEmptyBin(e.target.checked)}
      />
      {!emptyBin && (
        <>
          <table className="wms-table" aria-label="Count lines">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                {!hidden && <th className="num">Expected</th>}
                <th>Counted</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key}>
                  <td>
                    {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                    {l.extra && <div className="wms-muted">Found in bin</div>}
                  </td>
                  <td>{l.batchNo ?? '—'}</td>
                  {!hidden && (
                    <td className="num">
                      {l.expectedQty === null ? '—' : formatQty(l.expectedQty)}
                    </td>
                  )}
                  <td>
                    <NumberInput
                      label={`Counted ${l.skuCode}${l.batchNo ? ` ${l.batchNo}` : ''}`}
                      min={0}
                      step={1}
                      value={l.counted}
                      onChange={(e) => setCounted(l.key, e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="wms-form-grid three" aria-label="Add SKU found in bin">
            <SkuPicker
              label="Found something else?"
              value={extraSku}
              onChange={(id, code) => {
                setExtraSku(id);
                setExtraCode(code ?? '');
              }}
            />
            <TextInput
              label="Batch (optional)"
              value={extraBatch}
              onChange={(e) => setExtraBatch(e.target.value)}
            />
            <div>
              <button type="button" className="wms-btn" disabled={!extraSku} onClick={addExtra}>
                Add line
              </button>
            </div>
          </div>
        </>
      )}
      <TextInput
        label="Note (optional)"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      {missing && <p className="wms-muted">Enter a count for every line (0 if none).</p>}
      <div className="wms-form-actions">
        <button
          type="button"
          className="wms-btn primary"
          disabled={!ready || isLoading}
          onClick={() => void doSubmit()}
        >
          Submit count
        </button>
      </div>
    </div>
  );
}

function LinesTable({ task }: { task: CountTaskDetail }): JSX.Element {
  const canApprove = usePermission('wms.counts.approve');
  const showValue = task.lines.some((l) => l.varianceValuePaise !== undefined);
  return (
    <div className="wms-card">
      <h2>Count lines</h2>
      {task.lines.length === 0 ? (
        <p className="wms-muted">
          {task.status === 'cancelled' ? 'Cancelled before a count was submitted.' : 'No lines.'}
        </p>
      ) : (
        <table className="wms-table" aria-label="Count lines">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Batch</th>
              <th className="num">Expected</th>
              <th className="num">Counted</th>
              <th className="num">Variance</th>
              {showValue && <th className="num">Value</th>}
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {task.lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                </td>
                <td>{l.batchNo ?? '—'}</td>
                <td className="num">
                  {l.expectedQty === null ? 'Hidden' : formatQty(l.expectedQty)}
                </td>
                <td className="num">{formatQty(l.countedQty)}</td>
                <td className="num">
                  {signed(l.varianceQty)}
                  {l.variancePct !== null && (
                    <div className="wms-muted">{formatPct(l.variancePct)}</div>
                  )}
                </td>
                {showValue && <td className="num">{formatPaise(l.varianceValuePaise)}</td>}
                <td>
                  <P9Status status={l.status} />
                  {l.approvalLevel && l.status === 'pending_approval' && (
                    <div className="wms-muted">Needs {l.approvalLevel}</div>
                  )}
                  {l.approvedByName && (
                    <div className="wms-muted">
                      {l.status === 'rejected' ? 'Rejected' : 'Approved'} by {l.approvedByName}
                    </div>
                  )}
                  {l.adjustmentId && (
                    <div>
                      <Link to={`/warehouse/inventory/adjustments/${l.adjustmentId}`}>
                        {l.adjustmentNo}
                      </Link>
                    </div>
                  )}
                </td>
                <td>
                  {canApprove && l.status === 'pending_approval' && (
                    <VarianceActions
                      taskId={task.id}
                      lineId={l.id}
                      label={`${task.taskNo} ${l.skuCode}`}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
