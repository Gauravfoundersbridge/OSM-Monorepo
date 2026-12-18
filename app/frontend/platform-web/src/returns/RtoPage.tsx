import '../ndr/ndr.css';
import './returns.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate, formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { getRtoSummary, listRto, raiseRtoClaim, receiveRto } from './api';
import {
  RTO_DISPOSITION_LABELS,
  RTO_TABS,
  RTO_TAB_LABELS,
  RtoDisposition,
  RtoListQuery,
  RtoRow,
  RtoSummary,
  RtoTab,
} from './types';
import { humanise } from './format';
import { Dialog, StatusTabs } from './ui';

const FILTER_KEYS = ['reason', 'from', 'to', 'q'] as const;

/** Claims are for RTOs that are late, delivered but never received, missing or damaged. */
const canClaim = (r: RtoRow) =>
  !r.claimStatus &&
  (r.overdue ||
    (!!r.deliveredAt && !r.receivedAt) ||
    r.disposition === 'missing' ||
    r.disposition === 'scrap');

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${v.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

/** RTO tracker (§7.3, ClickPost "RTO"): shipments coming back, receipt with disposition, claims. */
export function RtoPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as RtoTab | null;
  const tab: RtoTab = tabParam && RTO_TABS.includes(tabParam) ? tabParam : 'in_transit';
  const query: RtoListQuery = useMemo(() => {
    const q: RtoListQuery = { tab, limit: 50 };
    for (const key of FILTER_KEYS) {
      const value = params.get(key);
      if (value) q[key] = value;
    }
    return q;
  }, [params, tab]);

  const [rows, setRows] = useState<RtoRow[] | null>(null);
  const [facets, setFacets] = useState<Partial<Record<RtoTab, number>>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState<RtoSummary | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<RtoRow | null>(null);
  const [claiming, setClaiming] = useState<RtoRow | null>(null);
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

  const load = useCallback((cursor?: string) => listRto({ ...query, cursor }), [query]);

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    load()
      .then((page) => {
        if (!active) return;
        setRows(page.items);
        setNextCursor(page.nextCursor);
        setFacets(page.facets?.tab ?? {});
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [load, reloadKey]);

  useEffect(() => {
    let active = true;
    getRtoSummary()
      .then((s) => active && setSummary(s))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [reloadKey]);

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

  async function act(live: () => Promise<unknown>, message: string) {
    setBusy(true);
    setErrors([]);
    setNotice(null);
    try {
      await live();
      setReceiving(null);
      setClaiming(null);
      setNotice(message);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>RTO</h1>
          <p>
            Shipments returning to origin after failed delivery. Receive each one at the warehouse
            with a disposition; raise a courier claim when it is overdue or missing.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/returns">
            Returns
          </Link>
          <Link className="button" to="/orders/settings/rto">
            RTO settings
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      <section className="rate-tiles" aria-label="RTO summary">
        <button type="button" className="rate-tile" onClick={() => update({ tab: '' })}>
          <span className="stat-label">In transit</span>
          <span className="rate-value">{summary?.inTransit ?? '—'}</span>
        </button>
        <button
          type="button"
          className="rate-tile"
          onClick={() => update({ tab: 'delivered_not_received' })}
        >
          <span className="stat-label">Awaiting receipt</span>
          <span className={`rate-value${summary?.awaitingReceipt ? ' danger' : ''}`}>
            {summary?.awaitingReceipt ?? '—'}
          </span>
        </button>
        <button type="button" className="rate-tile" onClick={() => update({ tab: 'claims' })}>
          <span className="stat-label">Claims</span>
          <span className="rate-value">{summary?.claims ?? '—'}</span>
        </button>
        <div className="rate-tile">
          <span className="stat-label">RTO rate (30 days)</span>
          <span className={`rate-value${(summary?.rtoRate30d ?? 0) > 15 ? ' danger' : ''}`}>
            {pct(summary?.rtoRate30d)}
          </span>
        </div>
        <div className="rate-tile">
          <span className="stat-label">RTO freight (expected)</span>
          <span className="rate-value">{summary ? formatPaise(summary.rtoFreightPaise) : '—'}</span>
        </div>
      </section>

      <section className="card">
        <StatusTabs
          label="RTO status"
          tabs={RTO_TABS}
          labels={RTO_TAB_LABELS}
          active={tab}
          counts={facets}
          onChange={(t) => update({ tab: t === 'in_transit' ? '' : t })}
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
              aria-label="Search AWB or order number"
              placeholder="Search AWB or order number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="RTO reason"
            value={params.get('reason') ?? ''}
            onChange={(e) => update({ reason: e.target.value })}
          >
            <option value="">All reasons</option>
            {(summary?.byReason ?? []).map((r) => (
              <option key={r.reason} value={r.reason}>
                {r.label ?? humanise(r.reason)} ({r.count})
              </option>
            ))}
          </select>
          <label className="inline">
            From{' '}
            <input
              type="date"
              aria-label="Initiated from"
              value={params.get('from') ?? ''}
              onChange={(e) => update({ from: e.target.value })}
            />
          </label>
          <label className="inline">
            To{' '}
            <input
              type="date"
              aria-label="Initiated to"
              value={params.get('to') ?? ''}
              onChange={(e) => update({ to: e.target.value })}
            />
          </label>
        </div>

        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && (
          <div className="empty">
            <strong>No RTO shipments here</strong>
            Shipments appear once a courier starts a return to origin.
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label="RTO shipments">
              <thead>
                <tr>
                  <th>AWB</th>
                  <th>Order</th>
                  <th>Courier</th>
                  <th>RTO reason</th>
                  <th>Initiated</th>
                  <th>Expected arrival</th>
                  <th>Delivered to origin</th>
                  <th>Received</th>
                  <th>Disposition</th>
                  <th>Claim</th>
                  <th className="num">RTO freight</th>
                  <th>Age</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.overdue ? 'overdue' : undefined}>
                    <td className="nowrap">
                      <Link className="mono" to={`/orders/shipments/${r.shipmentId}`}>
                        {r.awb ?? r.shipmentNo}
                      </Link>
                      {r.overdue && <div className="cell-sub danger">Overdue</div>}
                    </td>
                    <td className="nowrap">
                      <Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link>
                      <div className="cell-sub">
                        {r.customerName ?? ''}
                        {r.paymentMode === 'cod' ? ' · COD' : ''}
                      </div>
                    </td>
                    <td>{r.courierName ?? '—'}</td>
                    <td>
                      {r.reasonLabel ?? humanise(r.reason)}
                      {r.lastEventStatus && <div className="cell-sub">{r.lastEventStatus}</div>}
                    </td>
                    <td className="nowrap">{formatDateTime(r.initiatedAt)}</td>
                    <td className={`nowrap${r.overdue ? ' danger' : ''}`}>
                      {formatDate(r.expectedArrivalDate)}
                    </td>
                    <td className="nowrap">{formatDateTime(r.deliveredAt)}</td>
                    <td className="nowrap">{formatDateTime(r.receivedAt)}</td>
                    <td>
                      {r.disposition ? RTO_DISPOSITION_LABELS[r.disposition] : '—'}
                      {r.dispositionNotes && <div className="cell-sub">{r.dispositionNotes}</div>}
                    </td>
                    <td>{r.claimStatus ? humanise(r.claimStatus) : '—'}</td>
                    <td className="num">
                      {r.expectedRtoPaise != null ? formatPaise(r.expectedRtoPaise) : '—'}
                    </td>
                    <td className={`nowrap${r.overdue ? ' danger' : ''}`}>{r.ageDays} d</td>
                    <td className="nowrap">
                      {!r.receivedAt && (
                        <button
                          type="button"
                          className="small"
                          disabled={busy}
                          onClick={() => setReceiving(r)}
                        >
                          Receive
                        </button>
                      )}{' '}
                      {canClaim(r) && (
                        <button
                          type="button"
                          className="small ghost"
                          disabled={busy}
                          onClick={() => setClaiming(r)}
                        >
                          Raise claim
                        </button>
                      )}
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

      {receiving && (
        <ReceiveDialog
          row={receiving}
          busy={busy}
          onClose={() => setReceiving(null)}
          onConfirm={(disposition, notes) =>
            void act(
              () => receiveRto(receiving.id, { disposition, notes }),
              `RTO ${receiving.awb ?? receiving.shipmentNo} received (${RTO_DISPOSITION_LABELS[disposition]}).`,
            )
          }
        />
      )}
      {claiming && (
        <Dialog
          title={`Raise claim — ${claiming.awb ?? claiming.shipmentNo}`}
          confirmLabel="Raise claim"
          busy={busy}
          onClose={() => setClaiming(null)}
          onConfirm={() =>
            void act(() => raiseRtoClaim(claiming.id), 'Claim raised with the courier (draft).')
          }
        >
          <p className="muted">
            A claim for{' '}
            {claiming.orderValuePaise ? formatPaise(claiming.orderValuePaise) : 'the order value'}{' '}
            is drafted against {claiming.courierName ?? 'the courier'} for this RTO that has not
            reached the warehouse.
          </p>
        </Dialog>
      )}
    </>
  );
}

function ReceiveDialog({
  row,
  busy,
  onClose,
  onConfirm,
}: {
  row: RtoRow;
  busy: boolean;
  onClose: () => void;
  onConfirm: (disposition: RtoDisposition, notes?: string) => void;
}) {
  const [disposition, setDisposition] = useState<RtoDisposition>('restock');
  const [notes, setNotes] = useState('');
  return (
    <Dialog
      title={`Receive RTO — ${row.awb ?? row.shipmentNo}`}
      confirmLabel="Save receipt"
      busy={busy}
      danger={disposition === 'missing'}
      onClose={onClose}
      onConfirm={() => onConfirm(disposition, notes.trim() || undefined)}
    >
      <p className="muted">
        Order {row.orderNo} · {row.courierName ?? 'Courier'}. Restock puts the units back in stock;
        missing raises a claim with the courier.
      </p>
      <div className="option-list" role="radiogroup" aria-label="Disposition">
        {(Object.keys(RTO_DISPOSITION_LABELS) as RtoDisposition[]).map((d) => (
          <label key={d}>
            <input
              type="radio"
              name="disposition"
              checked={disposition === d}
              onChange={() => setDisposition(d)}
            />
            <span className="grow">{RTO_DISPOSITION_LABELS[d]}</span>
          </label>
        ))}
      </div>
      <label>
        Notes (optional)
        <textarea
          rows={2}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
    </Dialog>
  );
}
