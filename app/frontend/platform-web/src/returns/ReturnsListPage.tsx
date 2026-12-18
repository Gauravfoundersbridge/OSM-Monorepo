import '../ndr/ndr.css';
import './returns.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { getReturnSummary, listReturns } from './api';
import {
  QC_GRADE_LABELS,
  REFUND_SOURCE_LABELS,
  REFUND_STATUS_LABELS,
  RETURN_REASONS,
  RETURN_REASON_LABELS,
  RETURN_SOURCE_LABELS,
  RETURN_STATUSES,
  RETURN_STATUS_LABELS,
  RefundSource,
  ReturnListQuery,
  ReturnRow,
  ReturnSource,
  ReturnSummary,
  ReturnTab,
  returnStatusTone,
} from './types';
import { ageHoursText, humanise } from './format';
import { StatusTabs } from './ui';

const TABS: ReturnTab[] = ['open', ...RETURN_STATUSES, 'all'];
const TAB_LABELS = {
  open: 'Open',
  ...RETURN_STATUS_LABELS,
  all: 'All',
} as Record<ReturnTab, string>;

const FILTER_KEYS = ['reason', 'source', 'refundMethod', 'channel', 'from', 'to', 'q'] as const;

const qcText = (r: ReturnRow) =>
  r.qcResult
    ? r.qcResult === 'passed'
      ? 'Passed'
      : r.qcResult === 'failed'
        ? 'Failed'
        : (QC_GRADE_LABELS[r.qcResult as keyof typeof QC_GRADE_LABELS] ?? humanise(r.qcResult))
    : '—';

/** Returns workbench (§7.2, ClickPost "Returns"): requests through pickup, QC and refund. */
export function ReturnsListPage(): JSX.Element {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as ReturnTab | null;
  const tab: ReturnTab = tabParam && TABS.includes(tabParam) ? tabParam : 'open';
  const query: ReturnListQuery = useMemo(() => {
    const q: ReturnListQuery = { tab, limit: 50 };
    for (const key of FILTER_KEYS) {
      const value = params.get(key);
      if (value) q[key] = value;
    }
    return q;
  }, [params, tab]);

  const [rows, setRows] = useState<ReturnRow[] | null>(null);
  const [facets, setFacets] = useState<Partial<Record<ReturnTab, number>>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [summary, setSummary] = useState<ReturnSummary | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [search, setSearch] = useState(params.get('q') ?? '');

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback((cursor?: string) => listReturns({ ...query, cursor }), [query]);

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    load()
      .then((page) => {
        if (!active) return;
        setRows(page.items);
        setNextCursor(page.nextCursor);
        setTotal(page.total);
        setFacets(page.facets?.tab ?? {});
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    let active = true;
    getReturnSummary()
      .then((s) => active && setSummary(s))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await load(nextCursor);
      setRows((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const tiles: [string, number | undefined, ReturnTab, boolean][] = [
    ['Pending approval', summary?.pendingApproval, 'requested', true],
    ['Pending receipt', summary?.pendingReceipt, 'in_transit', false],
    ['Pending QC', summary?.pendingQc, 'received', false],
    ['Refund pending', summary?.refundPending, 'refund_pending', true],
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Returns</h1>
          <p>
            Return requests from customers, marketplaces and the desk: approval, reverse pickup,
            receipt, QC and refund. Create a return from the order record.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/returns/rto">
            RTO tracker
          </Link>
          <Link className="button" to="/orders/refunds">
            Refunds
          </Link>
          <Link className="button" to="/orders/settings/returns">
            Return settings
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="rate-tiles" aria-label="Returns summary">
        {tiles.map(([label, value, target, warn]) => (
          <button
            key={label}
            type="button"
            className="rate-tile"
            onClick={() => update({ tab: target })}
          >
            <span className="stat-label">{label}</span>
            <span className={`rate-value${warn && value ? ' danger' : ''}`}>{value ?? '—'}</span>
          </button>
        ))}
        {summary?.reasons30d?.length ? (
          <div className="rate-tile">
            <span className="stat-label">Top reason (30 days)</span>
            <span className="rate-value small-value">
              {summary.reasons30d[0].label ?? humanise(summary.reasons30d[0].reasonCode)}
              <span className="faint"> · {summary.reasons30d[0].count}</span>
            </span>
          </div>
        ) : null}
      </section>

      <section className="card">
        <StatusTabs
          label="Return status"
          tabs={TABS}
          labels={TAB_LABELS}
          active={tab}
          counts={facets}
          onChange={(t) => update({ tab: t === 'open' ? '' : t })}
        />

        <div className="filters">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: search.trim() });
            }}
          >
            <input
              type="search"
              aria-label="Search return, order or AWB"
              placeholder="Search return, order or AWB"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="Reason"
            value={params.get('reason') ?? ''}
            onChange={(e) => update({ reason: e.target.value })}
          >
            <option value="">All reasons</option>
            {RETURN_REASONS.map((r) => (
              <option key={r} value={r}>
                {RETURN_REASON_LABELS[r]}
              </option>
            ))}
          </select>
          <select
            aria-label="Source"
            value={params.get('source') ?? ''}
            onChange={(e) => update({ source: e.target.value })}
          >
            <option value="">All sources</option>
            {(Object.keys(RETURN_SOURCE_LABELS) as ReturnSource[]).map((s) => (
              <option key={s} value={s}>
                {RETURN_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="Refund method"
            value={params.get('refundMethod') ?? ''}
            onChange={(e) => update({ refundMethod: e.target.value })}
          >
            <option value="">Any refund method</option>
            {(Object.keys(REFUND_SOURCE_LABELS) as RefundSource[]).map((s) => (
              <option key={s} value={s}>
                {REFUND_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          <label className="inline">
            From{' '}
            <input
              type="date"
              aria-label="Requested from"
              value={params.get('from') ?? ''}
              onChange={(e) => update({ from: e.target.value })}
            />
          </label>
          <label className="inline">
            To{' '}
            <input
              type="date"
              aria-label="Requested to"
              value={params.get('to') ?? ''}
              onChange={(e) => update({ to: e.target.value })}
            />
          </label>
          {FILTER_KEYS.some((k) => params.get(k)) && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setSearch('');
                update(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])));
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && (
          <div className="empty">
            <strong>No returns here</strong>
            {tab === 'open'
              ? 'Returns start from the order record ("Create return"), the tracking page or a marketplace sync.'
              : 'Nothing matches these filters.'}
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table clickable" aria-label="Returns">
              <thead>
                <tr>
                  <th>Return</th>
                  <th>Order</th>
                  <th>Customer</th>
                  <th className="num">Items / qty</th>
                  <th>Reason</th>
                  <th>Requested</th>
                  <th>Status</th>
                  <th>Reverse AWB</th>
                  <th>Tracking</th>
                  <th>Received</th>
                  <th>QC</th>
                  <th className="num">Refund</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => navigate(`/orders/returns/${r.id}`)}>
                    <td className="nowrap">
                      <Link
                        className="mono"
                        to={`/orders/returns/${r.id}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.returnNo}
                      </Link>
                      <div className="cell-sub">{RETURN_SOURCE_LABELS[r.source] ?? r.source}</div>
                    </td>
                    <td className="nowrap">
                      <Link to={`/orders/${r.orderId}`} onClick={(e) => e.stopPropagation()}>
                        {r.orderNo}
                      </Link>
                      <div className="cell-sub">{(r.channel ?? '').toUpperCase()}</div>
                    </td>
                    <td>
                      {r.customerName ?? '—'}
                      {r.customerPhoneMasked && (
                        <div className="cell-sub">{r.customerPhoneMasked}</div>
                      )}
                    </td>
                    <td className="num">
                      {r.itemCount} / {r.unitCount}
                      {r.skus?.length ? (
                        <div className="cell-sub">
                          {r.skus.slice(0, 2).join(', ')}
                          {r.skus.length > 2 ? ` +${r.skus.length - 2}` : ''}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {r.reasonLabel ??
                        RETURN_REASON_LABELS[r.reasonCode as keyof typeof RETURN_REASON_LABELS] ??
                        humanise(r.reasonCode)}
                    </td>
                    <td className="nowrap">{formatDateTime(r.requestedAt)}</td>
                    <td>
                      <span className={`flag ${returnStatusTone(r.status)}`}>
                        {RETURN_STATUS_LABELS[r.status] ?? humanise(r.status)}
                      </span>
                      {r.claimStatus && (
                        <div className="cell-sub">Claim {humanise(r.claimStatus)}</div>
                      )}
                    </td>
                    <td className="nowrap">
                      {r.reverseAwb ? <span className="mono">{r.reverseAwb}</span> : '—'}
                      {r.reverseCourier && <div className="cell-sub">{r.reverseCourier}</div>}
                    </td>
                    <td>{humanise(r.trackingStatus)}</td>
                    <td className="nowrap">{formatDateTime(r.receivedAt)}</td>
                    <td>{qcText(r)}</td>
                    <td className="num nowrap">
                      {r.refundAmountPaise != null
                        ? formatPaise(r.refundAmountPaise)
                        : r.refundProposalPaise != null
                          ? formatPaise(r.refundProposalPaise)
                          : '—'}
                      <div className="cell-sub">
                        {r.refundStatus
                          ? REFUND_STATUS_LABELS[r.refundStatus]
                          : r.refundProposalPaise != null
                            ? 'Proposed'
                            : ''}
                      </div>
                    </td>
                    <td className={`nowrap${r.ageHours >= 72 && tab === 'open' ? ' danger' : ''}`}>
                      {ageHoursText(r.ageHours)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length > 0 && total != null && (
          <p className="faint">
            Showing {rows.length} of {total}
          </p>
        )}
        {nextCursor && (
          <div className="pager">
            <button type="button" onClick={() => void loadMore()}>
              Load more
            </button>
          </div>
        )}
      </section>
    </>
  );
}
