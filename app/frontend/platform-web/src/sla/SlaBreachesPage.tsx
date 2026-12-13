import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { orSample } from '../allocation/sampleAllocation';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { ago, formatDateTime } from '../orders/format';
import { ReasonDialog, SampleBanner } from '../orders/shared';
import { getSlaSummary, listSlaBreaches, resolveSlaBreach } from './api';
import { sampleBreaches, sampleResolveBreach, sampleSummary } from './sampleSla';
import {
  SLA_BREACH_REASONS,
  SLA_KINDS,
  SLA_KIND_LABELS,
  SlaBreach,
  SlaKind,
  SlaSummary,
} from './types';

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${v.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

const reasonLabel = (code: string | null) =>
  SLA_BREACH_REASONS.find((r) => r.code === code)?.label ?? code ?? '—';

/** SLA breaches desk: open / resolved, resolve with a reason, plus SLA performance tiles. */
export function SlaBreachesPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') === 'resolved' ? 'resolved' : 'open';
  const kind = (params.get('kind') || undefined) as SlaKind | undefined;
  const [rows, setRows] = useState<SlaBreach[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [sample, setSample] = useState(false);
  const [summary, setSummary] = useState<SlaSummary | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [resolving, setResolving] = useState<SlaBreach | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback(
    (cursor?: string) =>
      orSample(
        () => listSlaBreaches({ status, kind, cursor, limit: 50 }),
        () => sampleBreaches({ status, kind }),
        (page) => page.items.length === 0 && !cursor && !kind && status === 'open',
      ),
    [status, kind],
  );

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    load()
      .then(({ value, sample: s }) => {
        if (!active) return;
        setRows(value.items);
        setNextCursor(value.nextCursor);
        setSample(s || !!value.sample);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [load, reloadKey]);

  useEffect(() => {
    let active = true;
    orSample(() => getSlaSummary({ from: isoDaysAgo(30) }), sampleSummary)
      .then(({ value }) => active && setSummary(value))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const { value } = await load(nextCursor);
      setRows((current) => [...(current ?? []), ...value.items]);
      setNextCursor(value.nextCursor);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function resolve(reasonCode: string, note?: string) {
    if (!resolving) return;
    setBusy(true);
    setErrors([]);
    try {
      if (sample) sampleResolveBreach(resolving.id, reasonCode, note);
      else await resolveSlaBreach(resolving.id, reasonCode, note);
      setResolving(null);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
      setResolving(null);
    } finally {
      setBusy(false);
    }
  }

  const openCount = summary
    ? Object.values(summary.openBreaches).reduce((a, b) => a + (b ?? 0), 0)
    : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>SLA breaches</h1>
          <p>
            Orders and shipments that missed confirm, ship, pickup, delivery or NDR-response
            deadlines. Breaches close on their own when the step happens; resolve them with a reason
            for the SLA report.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/settings/sla">
            SLA settings
          </Link>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="rate-tiles" aria-label="SLA performance (30 days)">
        <div className="rate-tile good">
          <span className="stat-label">Confirmed within SLA</span>
          <span className="rate-value">{pct(summary?.performance.confirmedInSlaPct)}</span>
        </div>
        <div className="rate-tile good">
          <span className="stat-label">Shipped within SLA</span>
          <span className="rate-value">{pct(summary?.performance.shippedInSlaPct)}</span>
        </div>
        <div className="rate-tile good">
          <span className="stat-label">Delivered by promise</span>
          <span className="rate-value">{pct(summary?.performance.deliveredInPromisePct)}</span>
        </div>
        <Link className="rate-tile" to="/orders/all?sla=breached">
          <span className="stat-label">Orders with open breaches</span>
          <span className={`rate-value${openCount ? ' danger' : ''}`}>{openCount ?? '—'}</span>
        </Link>
        <Link className="rate-tile" to="/orders/all?sla=risk&sort=sla">
          <span className="stat-label">At risk (due in 2 h)</span>
          <span className="rate-value">{summary?.atRisk ?? '—'}</span>
        </Link>
      </section>

      {summary && <SlaBreakdown summary={summary} />}

      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Breach status">
          {(['open', 'resolved'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              className={status === s ? 'active' : undefined}
              onClick={() => update({ status: s === 'open' ? '' : s })}
            >
              {s === 'open' ? 'Open' : 'Resolved'}
              {s === 'open' && openCount != null && <span className="count">{openCount}</span>}
            </button>
          ))}
        </div>
        <div className="filters">
          <select
            aria-label="SLA step"
            value={kind ?? ''}
            onChange={(e) => update({ kind: e.target.value })}
          >
            <option value="">All steps</option>
            {SLA_KINDS.map((k) => (
              <option key={k} value={k}>
                {SLA_KIND_LABELS[k]}
                {summary?.openBreaches[k] ? ` (${summary.openBreaches[k]})` : ''}
              </option>
            ))}
          </select>
        </div>
        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && (
          <div className="empty">
            <strong>{status === 'open' ? 'No open breaches' : 'Nothing resolved yet'}</strong>
            {status === 'open' ? 'Every order is within its SLA.' : ''}
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table aria-label="SLA breaches">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Step</th>
                  <th>Location</th>
                  <th>Due</th>
                  <th>Breached</th>
                  <th>Age</th>
                  {status === 'resolved' ? (
                    <>
                      <th>Reason</th>
                      <th>Resolved</th>
                    </>
                  ) : (
                    <th />
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link className="mono" to={`/orders/${b.orderId}`}>
                        {b.orderNo}
                      </Link>
                      {b.channel && <div className="cell-sub">{b.channel}</div>}
                    </td>
                    <td>
                      <span className="flag critical">{SLA_KIND_LABELS[b.kind] ?? b.kind}</span>
                    </td>
                    <td className="muted">{b.locationName ?? '—'}</td>
                    <td className="nowrap">{formatDateTime(b.dueAt)}</td>
                    <td className="nowrap">{formatDateTime(b.breachedAt)}</td>
                    <td className="nowrap danger">{ago(b.breachedAt).replace(' ago', '')}</td>
                    {status === 'resolved' ? (
                      <>
                        <td>
                          {reasonLabel(b.reasonCode)}
                          {b.note && <div className="cell-sub">{b.note}</div>}
                        </td>
                        <td className="muted nowrap">
                          {formatDateTime(b.resolvedAt)}
                          {b.resolvedBy && <div className="cell-sub">{b.resolvedBy}</div>}
                        </td>
                      </>
                    ) : (
                      <td>
                        <button type="button" className="small" onClick={() => setResolving(b)}>
                          Resolve
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextCursor && (
          <div className="pager">
            <button type="button" onClick={() => void loadMore()}>
              Load more
            </button>
          </div>
        )}
      </section>

      {resolving && (
        <ReasonDialog
          title={`Resolve ${SLA_KIND_LABELS[resolving.kind]} breach on ${resolving.orderNo}`}
          intro="The reason feeds the SLA performance report (breaches by reason)."
          reasons={SLA_BREACH_REASONS}
          confirmLabel="Resolve breach"
          busy={busy}
          onClose={() => setResolving(null)}
          onConfirm={(code, note) => void resolve(code, note)}
        />
      )}
    </>
  );
}

type GroupKey = 'byChannel' | 'byLocation' | 'byCourier';
const GROUPS: [GroupKey, string][] = [
  ['byChannel', 'Channel'],
  ['byLocation', 'Location'],
  ['byCourier', 'Courier'],
];

/** Addendum A12: SLA by channel / location / courier, breaches by reason, open-order ageing. */
function SlaBreakdown({ summary }: { summary: SlaSummary }) {
  const [group, setGroup] = useState<GroupKey>('byChannel');
  const rows = summary[group] ?? [];
  const reasons = summary.byReason ?? [];
  const reasonMax = Math.max(1, ...reasons.map((r) => r.count));
  const ageing = summary.ageing ?? [];
  const ageMax = Math.max(1, ...ageing.map((a) => a.count));
  return (
    <div className="dash-grid sla-breakdown">
      <section className="card span-2">
        <div className="card-head">
          <h2>SLA performance by {GROUPS.find(([k]) => k === group)?.[1].toLowerCase()}</h2>
          <div className="segmented" role="group" aria-label="Group SLA by">
            {GROUPS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={group === key}
                onClick={() => setGroup(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="muted">No data for this period.</p>
        ) : (
          <table aria-label="SLA performance by group">
            <thead>
              <tr>
                <th>{GROUPS.find(([k]) => k === group)?.[1]}</th>
                <th className="num">Orders</th>
                <th className="num">Breached</th>
                <th className="num">Within SLA</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.name}</td>
                  <td className="num">{r.orders.toLocaleString('en-IN')}</td>
                  <td className="num">{r.breached.toLocaleString('en-IN')}</td>
                  <td className={`num${(r.inSlaPct ?? 100) < 90 ? ' danger' : ''}`}>
                    {pct(r.inSlaPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="card">
        <h2>Breaches by reason</h2>
        {reasons.length === 0 ? (
          <p className="muted">No resolved breaches yet.</p>
        ) : (
          <ul className="bar-list" aria-label="Breaches by reason">
            {reasons.map((r) => (
              <li key={r.reasonCode}>
                <span>{reasonLabel(r.reasonCode)}</span>
                <span className="bar">
                  <span style={{ width: `${(r.count / reasonMax) * 100}%` }} />
                </span>
                <b>{r.count}</b>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2>Open orders by age</h2>
        {ageing.length === 0 ? (
          <p className="muted">No open orders.</p>
        ) : (
          <ul className="bar-list" aria-label="Order ageing">
            {ageing.map((a) => (
              <li key={a.bucket}>
                <span>{a.bucket}</span>
                <span className="bar">
                  <span style={{ width: `${(a.count / ageMax) * 100}%` }} />
                </span>
                <b>{a.count}</b>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
