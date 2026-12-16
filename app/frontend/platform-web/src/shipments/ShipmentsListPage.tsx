import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { listCourierAccounts } from '../couriers/api';
import { CourierAccount } from '../couriers/types';
import { errorMessages, listLocations } from '../orders/api';
import { DebouncedInput } from '../orders/DebouncedInput';
import { Location } from '../orders/types';
import { ShipmentQuery, bulkShipments, exportShipments, listShipments, openFile } from './api';
import { ShipmentsTable } from './ShipmentsTable';
import { SHIPMENT_TABS, ShipmentBulkAction, ShipmentBulkResult, ShipmentPage } from './types';
import { downloadBlob } from './format';
import { Dialog } from './ui';

const LIMIT = 50;

/** Filter keys kept in the URL; names match GET /v1/shipments query parameters. */
const FILTER_KEYS = [
  'q',
  'courierAccountId',
  'mode',
  'locationId',
  'paymentMode',
  'destinationState',
  'delayed',
  'stuck',
  'weightVariance',
  'channel',
  'dateField',
  'from',
  'to',
] as const;

const STATES = [
  'Andhra Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Tamil Nadu',
  'Telangana',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

const SORTS: [string, string][] = [
  ['-created_at', 'Newest first'],
  ['created_at', 'Oldest first'],
  ['-last_event_at', 'Latest scan'],
  ['expected_delivery_date', 'EDD soonest'],
  ['status_changed_at', 'Longest in status'],
];

const BULK: { action: ShipmentBulkAction; label: string; danger?: boolean }[] = [
  { action: 'generate_labels', label: 'Generate labels' },
  { action: 'print_labels', label: 'Print labels' },
  { action: 'add_to_manifest', label: 'Add to manifest' },
  { action: 'request_pickup', label: 'Request pickup' },
  { action: 'refresh_tracking', label: 'Refresh tracking' },
  { action: 'cancel', label: 'Cancel (before pickup)', danger: true },
];

/** Shipments list (§6.2): ClickPost-style status tabs with counts, filters and bulk actions. */
export function ShipmentsListPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'all';
  const queryKey = params.toString();
  const query = useMemo<ShipmentQuery>(() => {
    const q: ShipmentQuery = {
      tab: tab === 'all' ? undefined : tab,
      sort: params.get('sort') ?? undefined,
    };
    for (const key of FILTER_KEYS) q[key] = params.get(key) ?? undefined;
    if (params.get('status')) q.status = params.get('status') ?? undefined;
    return q;
  }, [queryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFilters = FILTER_KEYS.some((k) => params.get(k)) || Boolean(params.get('status'));

  const [data, setData] = useState<ShipmentPage | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(hasFilters);
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<(ShipmentBulkResult & { label: string }) | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    setSelected(new Set());
    setData(null);
    listShipments({ ...query, limit: LIMIT })
      .then((page) => active && setData(page))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [query, reloadKey]);

  useEffect(() => {
    listCourierAccounts()
      .then(setAccounts)
      .catch(() => undefined);
    listLocations()
      .then(setLocations)
      .catch(() => undefined);
  }, []);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }

  const items = data?.items ?? [];
  const tabs = data?.facets.tabs ?? {};
  const toggle = useCallback(
    (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  async function runBulk(action: ShipmentBulkAction, label: string, reason?: string) {
    if (!selected.size) return;
    setBusy(true);
    setErrors([]);
    try {
      const res = await bulkShipments(action, [...selected], reason);
      setResult({ ...res, label });
      if (res.fileId) await openFile(res.fileId, 'labels.pdf');
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
      setConfirmCancel(false);
      setCancelReason('');
    }
  }

  async function loadMore() {
    if (!data?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = await listShipments({ ...query, limit: LIMIT, cursor: data.nextCursor });
      setData({ ...next, items: [...data.items, ...next.items] });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setLoadingMore(false);
    }
  }

  async function exportCsv() {
    try {
      downloadBlob(await exportShipments(query), 'shipments.csv');
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const activeFilterCount = FILTER_KEYS.filter((k) => k !== 'q' && params.get(k)).length;
  const awbOf = (id: string) => {
    const row = items.find((s) => s.id === id);
    return row?.awb ?? row?.shipmentNo ?? id;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Shipments</h1>
          <p>Every shipment by courier and AWB, from label to delivery or RTO.</p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/shipments/manifests">
            Manifests
          </Link>
          <Link className="button" to="/orders/shipments/pickups">
            Pickups
          </Link>
          <Link className="button primary" to="/orders/all?tab=confirmed">
            Ship orders
          </Link>
        </div>
      </div>

      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Shipment status">
          {SHIPMENT_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? 'active' : undefined}
              onClick={() => update({ tab: t.key === 'all' ? '' : t.key })}
            >
              {t.label} <span className="count">{data ? (tabs[t.key] ?? 0) : '–'}</span>
            </button>
          ))}
        </div>

        <div className="toolbar">
          <div className="filters">
            <DebouncedInput
              type="search"
              aria-label="Search shipments"
              placeholder="Search AWB, shipment no or order no"
              value={params.get('q') ?? ''}
              onCommit={(value) => update({ q: value })}
            />
            <button
              type="button"
              className={`filter-chip${activeFilterCount ? ' on' : ''}`}
              aria-expanded={showFilters}
              onClick={() => setShowFilters((s) => !s)}
            >
              Filters{activeFilterCount ? ` · ${activeFilterCount}` : ''}
            </button>
            {(['delayed', 'stuck'] as const).map((flag) => (
              <button
                key={flag}
                type="button"
                className={`filter-chip${params.get(flag) ? ' on' : ''}`}
                aria-pressed={Boolean(params.get(flag))}
                onClick={() => update({ [flag]: params.get(flag) ? '' : 'true' })}
              >
                {flag === 'delayed' ? 'Delayed' : 'Stuck'}
              </button>
            ))}
            <select
              aria-label="Sort"
              value={params.get('sort') ?? '-created_at'}
              onChange={(e) =>
                update({ sort: e.target.value === '-created_at' ? '' : e.target.value })
              }
            >
              {SORTS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button
                type="button"
                className="ghost"
                onClick={() => setParams(tab === 'all' ? {} : { tab }, { replace: true })}
              >
                Clear filters
              </button>
            )}
          </div>
          <span className="faint">
            {data ? `${items.length} of ${data.total.toLocaleString('en-IN')} shown` : 'Loading…'}
          </span>
        </div>

        {showFilters && (
          <div className="filter-panel" aria-label="Filters">
            <label>
              Courier
              <select
                aria-label="Courier"
                value={params.get('courierAccountId') ?? ''}
                onChange={(e) => update({ courierAccountId: e.target.value })}
              >
                <option value="">Any</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mode
              <select
                aria-label="Mode"
                value={params.get('mode') ?? ''}
                onChange={(e) => update({ mode: e.target.value })}
              >
                <option value="">Any</option>
                <option value="surface">Surface</option>
                <option value="air">Air</option>
                <option value="express">Express</option>
              </select>
            </label>
            <label>
              Ship-from
              <select
                aria-label="Location"
                value={params.get('locationId') ?? ''}
                onChange={(e) => update({ locationId: e.target.value })}
              >
                <option value="">Any</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Payment
              <select
                aria-label="Payment"
                value={params.get('paymentMode') ?? ''}
                onChange={(e) => update({ paymentMode: e.target.value })}
              >
                <option value="">Any</option>
                <option value="cod">COD</option>
                <option value="prepaid">Prepaid</option>
              </select>
            </label>
            <label>
              Destination state
              <select
                aria-label="Destination state"
                value={params.get('destinationState') ?? ''}
                onChange={(e) => update({ destinationState: e.target.value })}
              >
                <option value="">Any</option>
                {STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Channel
              <select
                aria-label="Channel"
                value={params.get('channel') ?? ''}
                onChange={(e) => update({ channel: e.target.value })}
              >
                <option value="">Any</option>
                {['shopify', 'amazon', 'flipkart', 'myntra', 'manual', 'csv', 'api'].map((c) => (
                  <option key={c} value={c}>
                    {c[0].toUpperCase() + c.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <select
                aria-label="Date field"
                value={params.get('dateField') ?? ''}
                onChange={(e) => update({ dateField: e.target.value })}
              >
                <option value="">Created</option>
                <option value="picked_up">Picked up</option>
                <option value="delivered">Delivered</option>
              </select>
            </label>
            <label>
              From
              <input
                type="date"
                aria-label="From date"
                value={params.get('from') ?? ''}
                onChange={(e) => update({ from: e.target.value })}
              />
            </label>
            <label>
              To
              <input
                type="date"
                aria-label="To date"
                value={params.get('to') ?? ''}
                onChange={(e) => update({ to: e.target.value })}
              />
            </label>
            <label className="check-inline">
              <input
                type="checkbox"
                checked={params.get('weightVariance') === 'true'}
                onChange={(e) => update({ weightVariance: e.target.checked ? 'true' : '' })}
              />
              Weight variance flagged
            </label>
          </div>
        )}

        <div className="bulk-bar" aria-label="Bulk actions">
          <span className="faint">
            {selected.size > 0 ? `${selected.size} selected` : 'Bulk actions'}
          </span>
          {BULK.map((b) => (
            <button
              key={b.action}
              type="button"
              className={`ghost${b.danger ? ' danger' : ''}`}
              disabled={!selected.size || busy}
              onClick={() =>
                b.action === 'cancel' ? setConfirmCancel(true) : void runBulk(b.action, b.label)
              }
            >
              {b.label}
            </button>
          ))}
          <button type="button" className="ghost" onClick={() => void exportCsv()}>
            Export CSV
          </button>
        </div>

        {result && (
          <div className="bulk-result" role="region" aria-label="Bulk action results">
            <div className="card-head">
              <strong>
                {result.label}: {result.results.filter((r) => r.ok).length} done,{' '}
                {result.results.filter((r) => !r.ok).length} not changed
              </strong>
              <button type="button" className="ghost" onClick={() => setResult(null)}>
                Dismiss
              </button>
            </div>
            {result.results.some((r) => !r.ok) && (
              <ul>
                {result.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.id}>
                      <span className="mono">{awbOf(r.id)}</span>: {r.error ?? 'Not changed'}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        {data && items.length === 0 ? (
          <div className="empty">
            <strong>No shipments here</strong>
            {hasFilters
              ? 'Try a different search or clear the filters.'
              : 'Ship a confirmed order from its order record to create the first shipment.'}
          </div>
        ) : (
          <ShipmentsTable
            items={items}
            loading={!data && errors.length === 0}
            selected={selected}
            onToggle={toggle}
            onToggleAll={() =>
              setSelected(
                items.every((s) => selected.has(s.id))
                  ? new Set()
                  : new Set(items.map((s) => s.id)),
              )
            }
          />
        )}
        {data?.nextCursor && (
          <div className="pager">
            <span className="faint">
              Showing {items.length} of {data.total.toLocaleString('en-IN')}
            </span>
            <button type="button" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </section>

      {confirmCancel && (
        <Dialog
          title={`Cancel ${selected.size} shipment(s)`}
          onClose={() => setConfirmCancel(false)}
        >
          <p className="muted">
            Cancels the AWB with the courier. Only shipments not yet picked up can be cancelled.
          </p>
          <label>
            Reason
            <input
              autoFocus
              value={cancelReason}
              maxLength={255}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </label>
          <div className="toolbar">
            <button type="button" onClick={() => setConfirmCancel(false)}>
              Go back
            </button>
            <button
              type="button"
              className="danger solid"
              disabled={!cancelReason.trim() || busy}
              onClick={() => void runBulk('cancel', 'Cancel', cancelReason.trim())}
            >
              Cancel shipments
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
