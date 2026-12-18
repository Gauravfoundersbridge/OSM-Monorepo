import '../ndr/ndr.css';
import './returns.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { parseRupees } from '../shared/format';
import { bulkApproveRefunds, downloadBankTransfers, listRefunds } from './api';
import {
  BulkResult,
  REFUND_REASONS,
  REFUND_REASON_LABELS,
  REFUND_SOURCES,
  REFUND_SOURCE_LABELS,
  REFUND_STATUSES,
  REFUND_STATUS_LABELS,
  RefundListQuery,
  RefundRow,
  RefundTab,
  refundStatusTone,
} from './types';
import { ageHoursText, humanise, readActor, saveActor } from './format';
import { Dialog, StatusTabs } from './ui';

const TABS: RefundTab[] = [...REFUND_STATUSES, 'all'];
const TAB_LABELS = { ...REFUND_STATUS_LABELS, all: 'All' } as Record<RefundTab, string>;
const FILTER_KEYS = ['source', 'reason', 'min', 'max', 'from', 'to', 'q'] as const;

/** Refunds queue (§7.4): tabs by status, approvals by amount, bank transfer export. */
export function RefundsListPage(): JSX.Element {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as RefundTab | null;
  const tab: RefundTab = tabParam && TABS.includes(tabParam) ? tabParam : 'pending_approval';
  const query: RefundListQuery = useMemo(() => {
    const q: RefundListQuery = { tab, limit: 50 };
    for (const key of ['source', 'reason', 'from', 'to', 'q'] as const) {
      const value = params.get(key);
      if (value) q[key] = value;
    }
    const min = parseRupees(params.get('min') ?? '');
    const max = parseRupees(params.get('max') ?? '');
    if (min) q.minPaise = min;
    if (max) q.maxPaise = max;
    return q;
  }, [params, tab]);

  const [rows, setRows] = useState<RefundRow[] | null>(null);
  const [facets, setFacets] = useState<Partial<Record<RefundTab, number>>>({});
  const [totalAmount, setTotalAmount] = useState<number | undefined>(undefined);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [actor, setActor] = useState(readActor());
  const [busy, setBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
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

  const load = useCallback((cursor?: string) => listRefunds({ ...query, cursor }), [query]);

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    setSelected(new Set());
    load()
      .then((page) => {
        if (!active) return;
        setRows(page.items);
        setNextCursor(page.nextCursor);
        setFacets(page.facets?.tab ?? {});
        setTotalAmount(page.totalAmountPaise);
        setTotal(page.total);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [load, reloadKey]);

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

  async function approveSelected() {
    setBusy(true);
    setErrors([]);
    try {
      saveActor(actor.trim());
      const result = await bulkApproveRefunds([...selected], actor.trim() || undefined);
      setBulkResult(result);
      setConfirming(false);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function exportCsv() {
    setErrors([]);
    try {
      await downloadBankTransfers();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const selectable = (r: RefundRow) => r.status === 'pending_approval';
  const selectableRows = rows?.filter(selectable) ?? [];
  const allSelected = selectableRows.length > 0 && selectableRows.every((r) => selected.has(r.id));
  const selectedAmount = (rows ?? [])
    .filter((r) => selected.has(r.id))
    .reduce((sum, r) => sum + r.amountPaise, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Refunds</h1>
          <p>
            Refunds from returns, cancellations and goodwill. Amounts above the limit need one or
            two approvals before they go to the gateway, bank transfer or store credit.
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => void exportCsv()}>
            Download bank transfers CSV
          </button>
          <Link className="button" to="/orders/settings/refunds">
            Refund settings
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="card">
        <StatusTabs
          label="Refund status"
          tabs={TABS}
          labels={TAB_LABELS}
          active={tab}
          counts={facets}
          onChange={(t) => update({ tab: t === 'pending_approval' ? '' : t })}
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
              aria-label="Search refund, order or return number"
              placeholder="Search refund, order or return number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="Refund source"
            value={params.get('source') ?? ''}
            onChange={(e) => update({ source: e.target.value })}
          >
            <option value="">All sources</option>
            {REFUND_SOURCES.map((s) => (
              <option key={s} value={s}>
                {REFUND_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="Refund reason"
            value={params.get('reason') ?? ''}
            onChange={(e) => update({ reason: e.target.value })}
          >
            <option value="">All reasons</option>
            {REFUND_REASONS.map((r) => (
              <option key={r} value={r}>
                {REFUND_REASON_LABELS[r]}
              </option>
            ))}
          </select>
          <input
            aria-label="Minimum amount"
            placeholder="Min ₹"
            inputMode="decimal"
            className="short"
            defaultValue={params.get('min') ?? ''}
            onBlur={(e) => update({ min: e.target.value.trim() })}
          />
          <input
            aria-label="Maximum amount"
            placeholder="Max ₹"
            inputMode="decimal"
            className="short"
            defaultValue={params.get('max') ?? ''}
            onBlur={(e) => update({ max: e.target.value.trim() })}
          />
          <label className="inline">
            From{' '}
            <input
              type="date"
              aria-label="Created from"
              value={params.get('from') ?? ''}
              onChange={(e) => update({ from: e.target.value })}
            />
          </label>
          <label className="inline">
            To{' '}
            <input
              type="date"
              aria-label="Created to"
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

        <div className="bulk-bar" aria-label="Bulk actions">
          <span className="faint">
            {selected.size > 0
              ? `${selected.size} selected · ${formatPaise(selectedAmount)}`
              : 'Select refunds pending approval'}
          </span>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => setConfirming(true)}
          >
            Approve selected
          </button>
          {totalAmount != null && (
            <span className="faint">
              {total ?? rows?.length ?? 0} refund{total === 1 ? '' : 's'} ·{' '}
              <strong>{formatPaise(totalAmount)}</strong> in this view
            </span>
          )}
        </div>

        {bulkResult && (
          <div className="bulk-result" role="region" aria-label="Bulk approve results">
            <strong>
              {bulkResult.succeeded} approved, {bulkResult.failed} failed
            </strong>
            {bulkResult.results
              .filter((r) => !r.ok)
              .slice(0, 10)
              .map((r) => (
                <div key={r.id} className="cell-sub">
                  {rows?.find((x) => x.id === r.id)?.refundNo ?? r.id.slice(0, 8)}: {r.error}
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
            <strong>No refunds here</strong>
            {tab === 'pending_approval'
              ? 'Nothing is waiting for approval.'
              : 'Nothing matches these filters.'}
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table clickable" aria-label="Refunds">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      disabled={!selectableRows.length}
                      checked={allSelected}
                      onChange={() =>
                        setSelected(
                          allSelected ? new Set() : new Set(selectableRows.map((r) => r.id)),
                        )
                      }
                    />
                  </th>
                  <th>Refund</th>
                  <th>Order</th>
                  <th>Return</th>
                  <th>Customer</th>
                  <th>Source</th>
                  <th>Reason</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th>Approvals</th>
                  <th>Created</th>
                  <th>Reference</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => navigate(`/orders/refunds/${r.id}`)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.refundNo}`}
                        disabled={!selectable(r)}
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
                      <Link
                        className="mono"
                        to={`/orders/refunds/${r.id}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.refundNo}
                      </Link>
                    </td>
                    <td className="nowrap">
                      <Link to={`/orders/${r.orderId}`} onClick={(e) => e.stopPropagation()}>
                        {r.orderNo}
                      </Link>
                      <div className="cell-sub">{(r.channel ?? '').toUpperCase()}</div>
                    </td>
                    <td className="nowrap">
                      {r.returnId ? (
                        <Link
                          to={`/orders/returns/${r.returnId}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {r.returnNo}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{r.customerName ?? '—'}</td>
                    <td>{REFUND_SOURCE_LABELS[r.source] ?? humanise(r.source)}</td>
                    <td>{REFUND_REASON_LABELS[r.reason] ?? humanise(r.reason)}</td>
                    <td className="num nowrap">{formatPaise(r.amountPaise)}</td>
                    <td>
                      <span className={`flag ${refundStatusTone(r.status)}`}>
                        {REFUND_STATUS_LABELS[r.status] ?? humanise(r.status)}
                      </span>
                      {r.failureReason && <div className="cell-sub danger">{r.failureReason}</div>}
                    </td>
                    <td className="nowrap">
                      {r.approvalsRequired
                        ? `${r.approvalsGiven} of ${r.approvalsRequired}`
                        : 'Auto'}
                    </td>
                    <td className="nowrap">
                      {formatDateTime(r.createdAt)}
                      {r.requestedBy && <div className="cell-sub">by {r.requestedBy}</div>}
                    </td>
                    <td className="mono">{r.gatewayRefundId ?? r.utr ?? '—'}</td>
                    <td className="nowrap">{ageHoursText(r.ageHours)}</td>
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

      {confirming && (
        <Dialog
          title={`Approve ${selected.size} refund${selected.size === 1 ? '' : 's'}`}
          confirmLabel="Approve refunds"
          busy={busy}
          onClose={() => setConfirming(false)}
          onConfirm={() => void approveSelected()}
        >
          <p className="muted">
            {formatPaise(selectedAmount)} in total. Refunds that need two approvers are skipped
            here; approve those from their record.
          </p>
          <label>
            Approver name
            <input
              maxLength={128}
              placeholder="Your name"
              value={actor}
              onChange={(e) => setActor(e.target.value)}
            />
            <span className="faint">Recorded on each approval (until sign-in arrives)</span>
          </label>
        </Dialog>
      )}
    </>
  );
}
