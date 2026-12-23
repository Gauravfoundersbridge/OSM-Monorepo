import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CountAccuracy, CountPlanStatus } from '../../api/types';
import {
  useCountPlanQuery,
  useGenerateCountTasksMutation,
  useUpdateCountPlanMutation,
  useZonesQuery,
} from '../../api/warehouseApi';
import {
  ErrorState,
  KpiCard,
  PageHeader,
  Skeleton,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { formatDate, formatPct } from '../p9-utils';
import { scheduleText, scopeText, signed } from './counts-utils';
import { CountsNav } from './CountsKit';

const TASK_STATUSES = ['open', 'in_progress', 'submitted', 'completed', 'cancelled'] as const;

/** Count plan record: scope, schedule, generate tasks, pause / resume / archive, accuracy. */
export function CountPlanDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const toast = useToast();
  const canManage = usePermission('wms.counts.manage');
  const { data: p, error, refetch, isLoading } = useCountPlanQuery(id);
  const zones = useZonesQuery(p?.locationId ?? '', { skip: !p });
  const [generate, { isLoading: generating }] = useGenerateCountTasksMutation();
  const [update, { isLoading: updating }] = useUpdateCountPlanMutation();
  const [failure, setFailure] = useState<string | null>(null);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !p) return <Skeleton lines={6} />;

  const zoneCodes = Object.fromEntries((zones.data ?? []).map((z) => [z.id, z.code]));

  const doGenerate = async (): Promise<void> => {
    const result = await generate(p.id);
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      toast(
        `${result.data.created} task(s) created${result.data.skipped ? `, ${result.data.skipped} bin(s) skipped (already have an open task)` : ''}`,
        'success',
      );
  };

  const setStatus = async (status: CountPlanStatus): Promise<void> => {
    const result = await update({ id: p.id, status, version: p.version });
    const err = resultError(result);
    setFailure(err);
    if (!err) toast(`Plan ${humanise(status).toLowerCase()}`, 'success');
  };

  return (
    <>
      <PageHeader
        title={p.name}
        subtitle={
          <>
            {p.planNo} · {p.locationCode} <P9Status status={p.status} />
          </>
        }
        crumbs={[
          { label: 'Counts' },
          { label: 'Count plans', to: '/warehouse/counts/plans' },
          { label: p.planNo },
        ]}
        actions={
          canManage && (
            <>
              {p.status === 'active' && (
                <button
                  type="button"
                  className="wms-btn primary"
                  disabled={generating}
                  onClick={() => void doGenerate()}
                >
                  Generate tasks now
                </button>
              )}
              {p.status === 'active' && (
                <button
                  type="button"
                  className="wms-btn"
                  disabled={updating}
                  onClick={() => void setStatus('paused')}
                >
                  Pause
                </button>
              )}
              {p.status === 'paused' && (
                <button
                  type="button"
                  className="wms-btn primary"
                  disabled={updating}
                  onClick={() => void setStatus('active')}
                >
                  Resume
                </button>
              )}
              {p.status !== 'archived' && (
                <button
                  type="button"
                  className="wms-btn danger"
                  disabled={updating}
                  onClick={() => void setStatus('archived')}
                >
                  Archive
                </button>
              )}
            </>
          )
        }
      />
      <CountsNav />
      {failure && <ActionError message={failure} />}
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Plan</h2>
          <dl className="wms-dl">
            <dt>Scope</dt>
            <dd>{scopeText(p.scope, zoneCodes)}</dd>
            <dt>Schedule</dt>
            <dd>{scheduleText(p.schedule)}</dd>
            <dt>Next run</dt>
            <dd>{formatDate(p.nextRunOn)}</dd>
            <dt>Last generated</dt>
            <dd>{formatDateTime(p.lastGeneratedAt)}</dd>
            <dt>Mode</dt>
            <dd>{p.blind ? 'Blind (expected quantities hidden)' : 'Informed'}</dd>
            <dt>Tolerance</dt>
            <dd>{formatPct(p.tolerancePct)}</dd>
          </dl>
        </div>
        <div className="wms-card">
          <h2>Tasks</h2>
          <dl className="wms-dl">
            {TASK_STATUSES.map((s) => (
              <span key={s} style={{ display: 'contents' }}>
                <dt>{humanise(s)}</dt>
                <dd>{formatQty(p.taskCounts[s] ?? 0)}</dd>
              </span>
            ))}
          </dl>
          <Link to={`/warehouse/counts/tasks?plan_id=${p.id}&view=all`}>See this plan’s tasks</Link>
        </div>
      </div>
      <AccuracyPanel accuracy={p.accuracy} />
    </>
  );
}

/** Accuracy = bins with zero variance ÷ bins counted (task.md §7.8). */
export function AccuracyPanel({ accuracy: a }: { accuracy: CountAccuracy }): JSX.Element {
  return (
    <section className="wms-card" aria-label="Accuracy">
      <h2>Accuracy</h2>
      <div className="wms-grid">
        <KpiCard
          label="Accuracy"
          value={formatPct(a.accuracyPct)}
          hint="Bins with zero variance ÷ bins counted"
        />
        <KpiCard
          label="Bins counted"
          value={formatQty(a.binsCounted)}
          hint={`${formatQty(a.binsZeroVariance)} with zero variance`}
        />
        <KpiCard
          label="Lines with variance"
          value={formatQty(a.linesWithVariance)}
          hint={`Net ${signed(a.netVarianceQty)} units`}
        />
        <KpiCard label="Pending approvals" value={formatQty(a.pendingApprovals)} />
      </div>
      {a.byZone.length > 0 && (
        <table className="wms-table" aria-label="Accuracy by zone">
          <thead>
            <tr>
              <th>Zone</th>
              <th className="num">Bins counted</th>
              <th className="num">Zero variance</th>
              <th className="num">Accuracy</th>
            </tr>
          </thead>
          <tbody>
            {a.byZone.map((z) => (
              <tr key={z.zoneCode}>
                <td>{z.zoneCode}</td>
                <td className="num">{formatQty(z.binsCounted)}</td>
                <td className="num">{formatQty(z.binsZeroVariance)}</td>
                <td className="num">{formatPct(z.accuracyPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
