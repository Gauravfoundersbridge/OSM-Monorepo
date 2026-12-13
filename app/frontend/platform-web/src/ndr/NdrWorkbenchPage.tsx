import './ndr.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { orSample } from '../allocation/sampleAllocation';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { bulkNdrAction, getNdrSummary, listNdrCases } from './api';
import { ageText, deadlineText } from './format';
import { sampleNdrAct, sampleNdrPage, sampleNdrSummary } from './sampleNdr';
import {
  AGE_BUCKETS,
  AGE_BUCKET_LABELS,
  CONTACT_STATUS_LABELS,
  CUSTOMER_RESPONSE_LABELS,
  ContactStatus,
  NDR_ACTION_LABELS,
  NDR_REASON_LABELS,
  NDR_TABS,
  NDR_TAB_LABELS,
  NdrBulkAction,
  NdrBulkResult,
  NdrCaseRow,
  NdrListQuery,
  NdrSummary,
  NdrTab,
  reasonLabel,
} from './types';

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${(v * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

const FILTER_KEYS = [
  'courierAccountId',
  'reason',
  'attempt',
  'ageBucket',
  'responseStatus',
  'pincode',
  'assignedTo',
  'priority',
  'q',
] as const;

/** NDR workbench (§7.1): failed delivery attempts to act on before they turn into RTO. */
export function NdrWorkbenchPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = ((params.get('tab') as NdrTab | null) ?? 'open') as NdrTab;
  const query: NdrListQuery = useMemo(() => {
    const q: NdrListQuery = { tab, limit: 50 };
    for (const key of FILTER_KEYS) {
      const value = params.get(key);
      if (!value) continue;
      if (key === 'priority') q.priority = value === 'true';
      else (q as Record<string, unknown>)[key] = value;
    }
    return q;
  }, [params, tab]);

  const [rows, setRows] = useState<NdrCaseRow[] | null>(null);
  const [facets, setFacets] = useState<Record<string, number>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState<NdrSummary | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<NdrBulkAction | null>(null);
  const [bulkResult, setBulkResult] = useState<NdrBulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState(params.get('q') ?? '');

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
        () => listNdrCases({ ...query, cursor }),
        () => sampleNdrPage(query),
        (page) =>
          page.items.length === 0 &&
          !cursor &&
          Object.values(page.facets?.tab ?? {}).every((n) => !n) &&
          FILTER_KEYS.every((k) => !params.get(k)),
      ),
    [query, params],
  );

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    setSelected(new Set());
    load()
      .then(({ value, sample: s }) => {
        if (!active) return;
        setRows(value.items);
        setNextCursor(value.nextCursor);
        setFacets((value.facets?.tab ?? {}) as Record<string, number>);
        setSample(s || !!value.sample);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [load, reloadKey]);

  useEffect(() => {
    let active = true;
    orSample(
      () => getNdrSummary(),
      sampleNdrSummary,
      (s) => !s.open && !Object.values(s.byTab).some(Boolean),
    )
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

  async function runBulk(extra: Parameters<typeof bulkNdrAction>[2]) {
    if (!bulk) return;
    setBusy(true);
    setErrors([]);
    const ids = [...selected];
    try {
      let result: NdrBulkResult;
      if (sample) {
        const results = ids.map((id) => {
          const path = bulk === 'prompt' ? 'contact' : bulk;
          const c = sampleNdrAct(id, path, { ...extra, channel: 'whatsapp' });
          return { id, ok: true, status: c.status };
        });
        result = { results, succeeded: results.length, failed: 0 };
      } else result = await bulkNdrAction(bulk, ids, extra);
      setBulkResult(result);
      setBulk(null);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const couriers = summary?.byCourier ?? [];
  const allSelected = !!rows?.length && rows.every((r) => selected.has(r.id));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>NDR workbench</h1>
          <p>
            Failed delivery attempts to act on before they turn into RTO. Customers get a WhatsApp
            prompt automatically; replies go to the courier as re-attempt, address change or RTO.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/settings/ndr">
            NDR settings
          </Link>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="rate-tiles" aria-label="NDR summary">
        <button type="button" className="rate-tile" onClick={() => update({ tab: '' })}>
          <span className="stat-label">Open NDRs</span>
          <span className={`rate-value${summary?.open ? ' danger' : ''}`}>
            {summary?.open ?? '—'}
          </span>
        </button>
        {AGE_BUCKETS.map((b) => (
          <button
            key={b}
            type="button"
            className="rate-tile"
            onClick={() => update({ tab: 'all', ageBucket: b })}
          >
            <span className="stat-label">Open {AGE_BUCKET_LABELS[b]}</span>
            <span
              className={`rate-value${b === '72h_plus' && summary?.byAge?.[b] ? ' danger' : ''}`}
            >
              {summary?.byAge?.[b] ?? '—'}
            </span>
          </button>
        ))}
        <div className="rate-tile">
          <span className="stat-label">Customer response rate</span>
          <span className="rate-value">{pct(summary?.responseRate)}</span>
        </div>
        <div className="rate-tile good">
          <span className="stat-label">NDR → delivered</span>
          <span className="rate-value">{pct(summary?.conversionRate)}</span>
        </div>
        <div className="rate-tile good">
          <span className="stat-label">RTO saved</span>
          <span className="rate-value">
            {summary ? formatPaise(summary.rtoSavedPaise ?? 0) : '—'}
          </span>
        </div>
      </section>

      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="NDR status">
          {NDR_TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'active' : undefined}
              onClick={() => update({ tab: t === 'open' ? '' : t })}
            >
              {NDR_TAB_LABELS[t]}
              {facets[t] != null && <span className="count">{facets[t]}</span>}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            className={tab === 'all' ? 'active' : undefined}
            onClick={() => update({ tab: 'all' })}
          >
            All active
            {facets.all != null && <span className="count">{facets.all}</span>}
          </button>
        </div>

        <div className="filters">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: search.trim() });
            }}
          >
            <input
              type="search"
              aria-label="Search AWB or order number"
              placeholder="Search AWB or order number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="Courier"
            value={params.get('courierAccountId') ?? ''}
            onChange={(e) => update({ courierAccountId: e.target.value })}
          >
            <option value="">All couriers</option>
            {couriers.map((c) => (
              <option key={c.courierAccountId} value={c.courierAccountId}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Reason"
            value={params.get('reason') ?? ''}
            onChange={(e) => update({ reason: e.target.value })}
          >
            <option value="">All reasons</option>
            {Object.entries(NDR_REASON_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Attempt"
            value={params.get('attempt') ?? ''}
            onChange={(e) => update({ attempt: e.target.value })}
          >
            <option value="">Any attempt</option>
            <option value="1">Attempt 1</option>
            <option value="2">Attempt 2</option>
            <option value="3+">Attempt 3+</option>
          </select>
          <select
            aria-label="Age"
            value={params.get('ageBucket') ?? ''}
            onChange={(e) => update({ ageBucket: e.target.value })}
          >
            <option value="">Any age</option>
            {AGE_BUCKETS.map((b) => (
              <option key={b} value={b}>
                {AGE_BUCKET_LABELS[b]}
              </option>
            ))}
          </select>
          <select
            aria-label="Response status"
            value={params.get('responseStatus') ?? ''}
            onChange={(e) => update({ responseStatus: e.target.value })}
          >
            <option value="">Any response</option>
            {(Object.keys(CONTACT_STATUS_LABELS) as ContactStatus[]).map((s) => (
              <option key={s} value={s}>
                {CONTACT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <input
            aria-label="Pincode"
            placeholder="Pincode"
            inputMode="numeric"
            maxLength={6}
            defaultValue={params.get('pincode') ?? ''}
            onBlur={(e) => update({ pincode: e.target.value.trim() })}
          />
          <input
            aria-label="Assigned to"
            placeholder="Assigned to"
            defaultValue={params.get('assignedTo') ?? ''}
            onBlur={(e) => update({ assignedTo: e.target.value.trim() })}
          />
          <label className="inline">
            <input
              type="checkbox"
              checked={params.get('priority') === 'true'}
              onChange={(e) => update({ priority: e.target.checked ? 'true' : '' })}
            />{' '}
            Priority only
          </label>
        </div>

        <div className="bulk-bar" aria-label="Bulk actions">
          <span className="faint">
            {selected.size > 0 ? `${selected.size} selected` : 'Bulk actions'}
          </span>
          {(
            [
              ['prompt', 'Send prompt'],
              ['reattempt', 'Re-attempt'],
              ['rto', 'Convert to RTO'],
              ['assign', 'Assign'],
            ] as [NdrBulkAction, string][]
          ).map(([action, label]) => (
            <button
              key={action}
              type="button"
              className="ghost"
              disabled={!selected.size || busy}
              onClick={() => setBulk(action)}
            >
              {label}
            </button>
          ))}
        </div>

        {bulkResult && (
          <div className="bulk-result" role="region" aria-label="Bulk action results">
            <strong>
              {bulkResult.succeeded} done, {bulkResult.failed} failed
            </strong>
            {bulkResult.results
              .filter((r) => !r.ok)
              .slice(0, 10)
              .map((r) => (
                <div key={r.id} className="cell-sub">
                  {r.id.slice(0, 8)}: {r.error}
                </div>
              ))}
            <button type="button" className="ghost small" onClick={() => setBulkResult(null)}>
              Dismiss
            </button>
          </div>
        )}

        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && (
          <div className="empty">
            <strong>No NDRs here</strong>
            {tab === 'open' ? 'Every failed attempt is being worked on.' : 'Nothing matches.'}
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label="NDR cases">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSelected}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))
                      }
                    />
                  </th>
                  <th>AWB</th>
                  <th>Order</th>
                  <th>Courier</th>
                  <th>Attempt</th>
                  <th>NDR reason</th>
                  <th>Raised</th>
                  <th>Age</th>
                  <th>Contact</th>
                  <th>Customer response</th>
                  <th>Action sent</th>
                  <th>Deadline</th>
                  <th className="num">COD</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.orderNo}`}
                        checked={selected.has(r.id)}
                        onChange={() =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (next.has(r.id)) next.delete(r.id);
                            else next.add(r.id);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className="nowrap">
                      {r.priority && (
                        <span className="flag critical" title="Priority: COD or high value">
                          P
                        </span>
                      )}{' '}
                      <Link className="mono" to={`/orders/ndr/${r.id}`}>
                        {r.awb ?? '—'}
                      </Link>
                      {r.fakeAttempt && <div className="cell-sub danger">Fake attempt flagged</div>}
                    </td>
                    <td>
                      <Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link>
                      <div className="cell-sub">
                        {r.destinationCity ?? ''} {r.destinationPincode ?? ''}
                      </div>
                    </td>
                    <td>{r.courierName ?? '—'}</td>
                    <td className="num">{r.attemptNo}</td>
                    <td>
                      {reasonLabel(r.reasonCode, r.reasonLabel)}
                      {r.courierReasonRaw && <div className="cell-sub">{r.courierReasonRaw}</div>}
                    </td>
                    <td className="nowrap">{formatDateTime(r.raisedAt)}</td>
                    <td className={`nowrap${r.ageHours >= 72 ? ' danger' : ''}`}>
                      {ageText(r.ageHours)}
                    </td>
                    <td>
                      {CONTACT_STATUS_LABELS[r.contactStatus] ?? r.contactStatus}
                      {r.assignedTo && <div className="cell-sub">Desk: {r.assignedTo}</div>}
                    </td>
                    <td>
                      {r.customerResponse ? CUSTOMER_RESPONSE_LABELS[r.customerResponse] : '—'}
                    </td>
                    <td>
                      {r.action ? NDR_ACTION_LABELS[r.action] : '—'}
                      {r.actionChannel && (
                        <div className="cell-sub">
                          via {r.actionChannel}
                          {r.courierAck ? ` · ${r.courierAck}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="nowrap">{deadlineText(r.deadlineAt)}</td>
                    <td className="num">
                      {r.codAmountPaise ? formatPaise(r.codAmountPaise) : '—'}
                    </td>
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

      {bulk && (
        <BulkDialog
          action={bulk}
          count={selected.size}
          busy={busy}
          onClose={() => setBulk(null)}
          onConfirm={(extra) => void runBulk(extra)}
        />
      )}
    </>
  );
}

const BULK_TITLES: Record<NdrBulkAction, string> = {
  prompt: 'Send WhatsApp prompt',
  reattempt: 'Request re-attempt',
  rto: 'Convert to RTO',
  assign: 'Assign',
};

function BulkDialog({
  action,
  count,
  busy,
  onClose,
  onConfirm,
}: {
  action: NdrBulkAction;
  count: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: (extra: {
    date?: string;
    instructions?: string;
    assignedTo?: string | null;
    reason?: string;
  }) => void;
}) {
  const [date, setDate] = useState(tomorrow());
  const [text, setText] = useState('');
  const title = `${BULK_TITLES[action]} — ${count} NDR${count === 1 ? '' : 's'}`;
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {action === 'prompt' && (
          <p className="muted">
            Customers of website orders get the WhatsApp prompt with Deliver tomorrow, Change
            address and Cancel buttons. Marketplace orders are skipped.
          </p>
        )}
        {action === 'reattempt' && (
          <>
            <label>
              Re-attempt on
              <input
                type="date"
                value={date}
                min={tomorrow()}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              Instructions for the courier (optional)
              <textarea
                rows={2}
                maxLength={250}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          </>
        )}
        {action === 'rto' && (
          <label>
            Reason (optional)
            <input maxLength={250} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        {action === 'assign' && (
          <label>
            Assign to (empty = unassign)
            <input
              autoFocus
              maxLength={128}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Go back
          </button>
          <button
            type="button"
            className={action === 'rto' ? 'danger solid' : 'primary'}
            disabled={busy}
            onClick={() =>
              onConfirm(
                action === 'reattempt'
                  ? { date, instructions: text.trim() || undefined }
                  : action === 'rto'
                    ? { reason: text.trim() || undefined }
                    : action === 'assign'
                      ? { assignedTo: text.trim() || null }
                      : {},
              )
            }
          >
            {busy ? 'Working…' : BULK_TITLES[action]}
          </button>
        </div>
      </div>
    </div>
  );
}
