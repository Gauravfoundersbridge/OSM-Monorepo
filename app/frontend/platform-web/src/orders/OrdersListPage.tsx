import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BulkAllocateToLocationDialog,
  BulkAssignCourierDialog,
} from '../allocation/BulkAllocationDialogs';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import {
  ListOrdersParams,
  bulkOrderAction,
  errorMessages,
  listLocations,
  listOrderExceptions,
  listOrders,
} from './api';
import { DebouncedInput } from './DebouncedInput';
import { ago, formatDateTime, maskPhone, slaText } from './format';
import { useReasons } from './reasons';
import {
  SAMPLE_LOCATIONS,
  isSampleId,
  sampleBulkAction,
  sampleDataEnabled,
  sampleOrderList,
} from './sampleOrders';
import { ReasonDialog, SampleBanner } from './shared';
import { formatPaise } from './totals';
import {
  BulkAction,
  BulkResult,
  EXCEPTION_LABELS,
  Order,
  OrderPage,
  ORDER_TABS,
  OrderStatus,
  SOURCE_LABELS,
} from './types';

const LIMIT = 50;
const VIEWS_KEY = 'oms.orders.savedViews';
/** Filter keys kept in the URL (everything except the tab). */
const FILTER_KEYS = [
  'q',
  'payment',
  'channel',
  'source',
  'priority',
  'b2b',
  'from',
  'to',
  'min',
  'max',
  'pincode',
  'tag',
  'sla',
] as const;

const CHANNEL_OPTIONS = ['shopify', 'amazon', 'flipkart', 'myntra', 'manual', 'csv', 'api'];

const SORTS: [string, string][] = [
  ['-order_date', 'Newest first'],
  ['order_date', 'Oldest first'],
  ['sla', 'SLA: least time left'],
  ['-total_paise', 'Amount: high to low'],
  ['total_paise', 'Amount: low to high'],
];

/** Bulk actions from §5.1 that arrive in later phases; shown disabled with the phase. */
const LATER_BULK: [string, number][] = [
  ['Generate labels', 3],
  ['Print invoices and labels', 3],
  ['Add to manifest', 3],
  ['Push status to channel', 10],
];

interface SavedView {
  name: string;
  query: string;
}

function readViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(VIEWS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SavedView[]) : [];
  } catch {
    return [];
  }
}

function writeViews(views: SavedView[]) {
  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
  } catch {
    // Storage blocked (private mode): views last for this visit only.
  }
}

const rupeesToPaise = (value: string | null) =>
  value && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : undefined;
const bool = (value: string | null) => (value === '1' ? true : value === '0' ? false : undefined);

/** URL → API query (contract: GET /v1/orders filters). */
function toListParams(params: URLSearchParams): ListOrdersParams {
  const tab = params.get('tab') ?? '';
  return {
    status: tab && tab !== 'exceptions' ? (tab as OrderStatus) : undefined,
    search: params.get('q') || undefined,
    paymentMode: (params.get('payment') || undefined) as ListOrdersParams['paymentMode'],
    channel: params.get('channel') || undefined,
    source: params.get('source') || undefined,
    priority: bool(params.get('priority')),
    isB2b: bool(params.get('b2b')),
    from: params.get('from') || undefined,
    to: params.get('to') || undefined,
    minTotalPaise: rupeesToPaise(params.get('min')),
    maxTotalPaise: rupeesToPaise(params.get('max')),
    pincode: params.get('pincode') || undefined,
    tag: params.get('tag') || undefined,
    slaBreached:
      params.get('sla') === 'breached' ? true : params.get('sla') === 'ok' ? false : undefined,
    slaAtRisk: params.get('sla') === 'risk' ? true : undefined,
    sort: params.get('sort') || '-order_date',
  };
}

const PAYMENT_BADGE: Record<string, string> = {
  cod: 'COD',
  prepaid: 'Prepaid',
  credit: 'Credit',
  partial: 'Partial',
};

/** Orders list v2 (§5.1): status tabs with live counts, filters, bulk actions, saved views. */
export function OrdersListPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') ?? (params.get('status') || '');
  const queryKey = params.toString();
  const listParams = useMemo(() => toListParams(params), [queryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFilters = FILTER_KEYS.some((k) => params.get(k));

  const [data, setData] = useState<OrderPage | null>(null);
  const [exceptionCount, setExceptionCount] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [newOrders, setNewOrders] = useState(0);
  const [locations, setLocations] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState(-1);
  const [dialog, setDialog] = useState<BulkAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<(BulkResult & { action: string }) | null>(null);
  const [views, setViews] = useState<SavedView[]>(readViews);
  const [naming, setNaming] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [notice, setNotice] = useState('');
  const [showFilters, setShowFilters] = useState(hasFilters);
  const reasons = useReasons();
  const sample = data?.sample === true;

  // Legacy links used ?status=…; move them to the tab parameter.
  useEffect(() => {
    if (params.get('status') && !params.get('tab'))
      update({ tab: params.get('status') ?? '', status: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchPage = useCallback(
    async (cursor?: string): Promise<OrderPage> => {
      const query = { ...listParams, cursor, limit: LIMIT };
      const exceptionsTab = tab === 'exceptions';
      try {
        const page = await (exceptionsTab ? listOrderExceptions(query) : listOrders(query));
        const all = Object.values(page.facets.status ?? {}).reduce((a, b) => a + b, 0);
        const empty = page.items.length === 0 && (all === 0 || exceptionsTab) && !hasFilters;
        if (empty && !cursor && sampleDataEnabled()) return sampleOrderList(query, exceptionsTab);
        return page;
      } catch (error) {
        if (sampleDataEnabled()) return sampleOrderList(query, exceptionsTab);
        throw error;
      }
    },
    [listParams, tab, hasFilters],
  );

  useEffect(() => {
    let active = true;
    setErrors([]);
    setSelected(new Set());
    setFocus(-1);
    setNewOrders(0);
    fetchPage()
      .then((page) => active && setData(page))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    const rest = { ...listParams, status: undefined };
    listOrderExceptions({ ...rest, limit: 1 })
      .then((page) => {
        if (!active) return;
        setExceptionCount(
          page.total === 0 && sampleDataEnabled() ? sampleOrderList(rest, true).total : page.total,
        );
      })
      .catch(
        () =>
          active &&
          setExceptionCount(sampleDataEnabled() ? sampleOrderList(rest, true).total : null),
      );
    return () => {
      active = false;
    };
  }, [fetchPage, listParams, reloadKey]);

  useEffect(() => {
    let active = true;
    listLocations()
      .then((items) => (items.length || !sampleDataEnabled() ? items : SAMPLE_LOCATIONS))
      .catch(() => (sampleDataEnabled() ? SAMPLE_LOCATIONS : []))
      .then(
        (items) => active && setLocations(Object.fromEntries(items.map((l) => [l.id, l.name]))),
      );
    return () => {
      active = false;
    };
  }, []);

  // Live updates (§5.1): refresh counts every 30 s; a banner offers new orders.
  useEffect(() => {
    if (!data || sample || tab === 'exceptions') return;
    const loadedTotal = data.total;
    const timer = setInterval(() => {
      listOrders({ ...listParams, limit: 1 })
        .then((page) => {
          setData((current) => (current ? { ...current, facets: page.facets } : current));
          setNewOrders(Math.max(0, page.total - loadedTotal));
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [data, sample, tab, listParams]);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }

  async function loadMore() {
    if (!data?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = await fetchPage(data.nextCursor);
      setData({ ...next, items: [...data.items, ...next.items] });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setLoadingMore(false);
    }
  }

  const items = useMemo(() => data?.items ?? [], [data]);
  const statusFacets = data?.facets.status ?? {};
  const allCount = Object.values(statusFacets).reduce((a, b) => a + b, 0);
  const countFor = (key: string) =>
    key === '' ? allCount : key === 'exceptions' ? exceptionCount : (statusFacets[key] ?? 0);
  const allSelected = items.length > 0 && items.every((o) => selected.has(o.id));
  const orderNo = (id: string) => items.find((o) => o.id === id)?.orderNo ?? id;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const targetIds = useCallback((): string[] => {
    if (selected.size) return [...selected];
    const focused = items[focus];
    return focused ? [focused.id] : [];
  }, [selected, items, focus]);

  async function runBulk(
    action: BulkAction,
    reasonCode?: string,
    note?: string,
    extra: Record<string, unknown> = {},
  ) {
    const ids = targetIds();
    if (!ids.length) return;
    setBusy(true);
    setErrors([]);
    try {
      const result = ids.every(isSampleId)
        ? sampleBulkAction(action, ids, reasonCode, note, extra)
        : await bulkOrderAction(action, ids, reasonCode, note, extra);
      setBulkResult({ ...result, action });
      setDialog(null);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  function startBulk(action: BulkAction) {
    if (!targetIds().length) {
      setNotice('Select orders first (x selects the highlighted row).');
      return;
    }
    if (['hold', 'cancel', 'allocate_to_location', 'assign_courier'].includes(action))
      setDialog(action);
    else void runBulk(action);
  }

  function exportCsv() {
    const rows = items.filter((o) => !selected.size || selected.has(o.id));
    const header = [
      'Order no',
      'Channel',
      'Channel order id',
      'Order date',
      'Customer',
      'City',
      'Pincode',
      'Payment',
      'Status',
      'Total (₹)',
    ];
    const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = rows.map((o) =>
      [
        o.orderNo,
        o.channel,
        o.channelOrderId ?? '',
        o.orderDate,
        o.customerName,
        o.shippingAddress.city,
        o.shippingAddress.pincode,
        o.paymentMode,
        o.status,
        (o.totalPaise / 100).toFixed(2),
      ]
        .map(String)
        .map(quote)
        .join(','),
    );
    try {
      const url = URL.createObjectURL(
        new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orders.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setNotice('Export is not available in this browser.');
    }
  }

  // Keyboard shortcuts (§5.1): j k move, x select, c confirm, h hold, a allocate, p print, ? help.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (dialog || e.metaKey || e.ctrlKey || e.altKey) return;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    const key = e.key;
    if (key === 'j') setFocus((f) => Math.min(items.length - 1, f + 1));
    else if (key === 'k') setFocus((f) => Math.max(0, f - 1));
    else if (key === 'x' && items[focus]) toggle(items[focus].id);
    else if (key === 'o' || key === 'Enter') {
      if (items[focus]) navigate(`/orders/${items[focus].id}`);
      else return;
    } else if (key === 'c') startBulk('confirm');
    else if (key === 'h') startBulk('hold');
    else if (key === 'a') startBulk('allocate');
    else if (key === 'p') setNotice('Printing invoices and labels arrives in Phase 3.');
    else if (key === '?') setShowHelp((s) => !s);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  function saveView(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = [...views.filter((v) => v.name !== trimmed), { name: trimmed, query: queryKey }];
    setViews(next);
    writeViews(next);
    setNaming(null);
  }

  function deleteView(name: string) {
    const next = views.filter((v) => v.name !== name);
    setViews(next);
    writeViews(next);
  }

  const activeFilterCount = FILTER_KEYS.filter((k) => k !== 'q' && params.get(k)).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Orders</h1>
          <p>
            Every order in this organisation. Press <kbd>?</kbd> for keyboard shortcuts.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/import">
            Import orders
          </Link>
          <Link className="button primary" to="/orders/new">
            Create order
          </Link>
        </div>
      </div>

      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {newOrders > 0 && (
        <div className="notice live-banner" role="status">
          {newOrders} new {newOrders === 1 ? 'order has' : 'orders have'} arrived.{' '}
          <button type="button" className="ghost" onClick={() => setReloadKey((k) => k + 1)}>
            Show them
          </button>
        </div>
      )}

      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Order status">
          {ORDER_TABS.map((t) => {
            const count = countFor(t.key);
            return (
              <button
                key={t.key || 'all'}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={tab === t.key ? 'active' : undefined}
                onClick={() => update({ tab: t.key })}
              >
                {t.label} <span className="count">{count ?? '–'}</span>
              </button>
            );
          })}
        </div>

        <div className="views-row" aria-label="Saved views">
          <span className="faint">Views</span>
          {views.length === 0 && <span className="faint">none saved yet</span>}
          {views.map((view) => (
            <span
              key={view.name}
              className={`view-chip${view.query === queryKey ? ' active' : ''}`}
            >
              <button
                type="button"
                className="ghost"
                onClick={() => setParams(new URLSearchParams(view.query), { replace: true })}
              >
                {view.name}
              </button>
              <button
                type="button"
                className="ghost"
                aria-label={`Delete view ${view.name}`}
                onClick={() => deleteView(view.name)}
              >
                ×
              </button>
            </span>
          ))}
          {naming === null ? (
            <button type="button" className="ghost" onClick={() => setNaming('')}>
              + Save current view
            </button>
          ) : (
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                saveView(naming);
              }}
            >
              <input
                autoFocus
                aria-label="View name"
                placeholder="View name"
                value={naming}
                maxLength={40}
                onChange={(e) => setNaming(e.target.value)}
              />
              <button type="submit" disabled={!naming.trim()}>
                Save
              </button>
              <button type="button" className="ghost" onClick={() => setNaming(null)}>
                Cancel
              </button>
            </form>
          )}
        </div>

        <div className="toolbar">
          <div className="filters">
            <DebouncedInput
              type="search"
              aria-label="Search orders"
              placeholder="Search order no, channel order id, customer name or phone"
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
            <select
              aria-label="Sort"
              value={params.get('sort') ?? '-order_date'}
              onChange={(e) =>
                update({ sort: e.target.value === '-order_date' ? '' : e.target.value })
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
                onClick={() => {
                  const next = new URLSearchParams();
                  if (tab) next.set('tab', tab);
                  setParams(next, { replace: true });
                }}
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
              Payment
              <select
                aria-label="Payment mode"
                value={params.get('payment') ?? ''}
                onChange={(e) => update({ payment: e.target.value })}
              >
                <option value="">Any</option>
                <option value="prepaid">Prepaid</option>
                <option value="cod">Cash on delivery</option>
                <option value="credit">Credit (B2B)</option>
                <option value="partial">Partial</option>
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
                {CHANNEL_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c === 'csv' ? 'CSV import' : c[0].toUpperCase() + c.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Source
              <select
                aria-label="Source"
                value={params.get('source') ?? ''}
                onChange={(e) => update({ source: e.target.value })}
              >
                <option value="">Any</option>
                {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Priority
              <select
                aria-label="Priority"
                value={params.get('priority') ?? ''}
                onChange={(e) => update({ priority: e.target.value })}
              >
                <option value="">Any</option>
                <option value="1">Priority only</option>
                <option value="0">Not priority</option>
              </select>
            </label>
            <label>
              B2B
              <select
                aria-label="B2B"
                value={params.get('b2b') ?? ''}
                onChange={(e) => update({ b2b: e.target.value })}
              >
                <option value="">Any</option>
                <option value="1">B2B only</option>
                <option value="0">B2C only</option>
              </select>
            </label>
            <label>
              Order date from
              <input
                type="date"
                value={params.get('from') ?? ''}
                onChange={(e) => update({ from: e.target.value })}
              />
            </label>
            <label>
              Order date to
              <input
                type="date"
                value={params.get('to') ?? ''}
                onChange={(e) => update({ to: e.target.value })}
              />
            </label>
            <label>
              Amount from (₹)
              <DebouncedInput
                type="number"
                min={0}
                value={params.get('min') ?? ''}
                onCommit={(v) => update({ min: v })}
              />
            </label>
            <label>
              Amount to (₹)
              <DebouncedInput
                type="number"
                min={0}
                value={params.get('max') ?? ''}
                onCommit={(v) => update({ max: v })}
              />
            </label>
            <label>
              Pincode
              <DebouncedInput
                inputMode="numeric"
                maxLength={6}
                value={params.get('pincode') ?? ''}
                onCommit={(v) => update({ pincode: v })}
              />
            </label>
            <label>
              SLA
              <select
                aria-label="SLA breached"
                value={params.get('sla') ?? ''}
                onChange={(e) => update({ sla: e.target.value })}
              >
                <option value="">Any</option>
                <option value="breached">SLA breached</option>
                <option value="risk">At risk (due within 2 h)</option>
                <option value="ok">Within SLA</option>
              </select>
            </label>
            <label>
              Tag
              <DebouncedInput
                value={params.get('tag') ?? ''}
                onCommit={(v) => update({ tag: v })}
              />
            </label>
          </div>
        )}

        <div className="bulk-bar" aria-label="Bulk actions">
          <span className="faint">
            {selected.size > 0 ? `${selected.size} selected` : 'Bulk actions'}
          </span>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => startBulk('confirm')}
          >
            Confirm
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => startBulk('hold')}
          >
            Hold with reason
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => startBulk('release')}
          >
            Release
          </button>
          <button
            type="button"
            className="ghost danger"
            disabled={!selected.size || busy}
            onClick={() => startBulk('cancel')}
          >
            Cancel with reason
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            title="Allocates each confirmed order to its recommended location and courier"
            onClick={() => startBulk('allocate')}
          >
            Allocate (auto)
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => startBulk('allocate_to_location')}
          >
            Allocate to location
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!selected.size || busy}
            onClick={() => startBulk('assign_courier')}
          >
            Assign courier
          </button>
          <button type="button" className="ghost" disabled={!items.length} onClick={exportCsv}>
            Export
          </button>
          {LATER_BULK.map(([label, phase]) => (
            <button
              key={label}
              type="button"
              className="ghost"
              disabled
              title={`Available in Phase ${phase}`}
            >
              {label}
            </button>
          ))}
        </div>

        {bulkResult && (
          <div className="bulk-result" role="region" aria-label="Bulk action results">
            <div className="card-head">
              <strong>
                {bulkResult.action[0].toUpperCase() + bulkResult.action.slice(1).replace(/_/g, ' ')}
                : {bulkResult.succeeded} done, {bulkResult.failed} not changed
              </strong>
              <button type="button" className="ghost" onClick={() => setBulkResult(null)}>
                Dismiss
              </button>
            </div>
            {bulkResult.failed > 0 && (
              <ul>
                {bulkResult.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.id}>
                      <span className="mono">{orderNo(r.id)}</span>: {r.error ?? 'Not changed'}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        {data && items.length === 0 ? (
          <div className="empty">
            <strong>No orders here</strong>
            {hasFilters
              ? 'Try a different search or clear the filters.'
              : 'Create an order or import a file to get started.'}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSelected}
                      disabled={!items.length}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(items.map((o) => o.id)))
                      }
                    />
                  </th>
                  <th>Order no</th>
                  <th>Channel</th>
                  <th>Order date</th>
                  <th>Customer</th>
                  <th className="num">Items</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th>Ship-from</th>
                  <th>Courier · AWB</th>
                  <th>SLA</th>
                  <th>Flags</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {!data &&
                  Array.from({ length: 6 }, (_, i) => (
                    <tr key={i}>
                      <td colSpan={13}>
                        <div className="skeleton" style={{ height: 18 }} />
                      </td>
                    </tr>
                  ))}
                {items.map((order, index) => (
                  <OrderRow
                    key={order.id}
                    order={order}
                    focused={index === focus}
                    selected={selected.has(order.id)}
                    location={
                      order.shipFromLocationId ? locations[order.shipFromLocationId] : undefined
                    }
                    onToggle={() => toggle(order.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data?.nextCursor && (
          <div className="pager">
            <span className="faint">
              Showing {items.length} of {data.total.toLocaleString('en-IN')}
            </span>
            <button type="button" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </section>

      {dialog === 'allocate_to_location' && (
        <BulkAllocateToLocationDialog
          count={targetIds().length}
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(locationId) => void runBulk(dialog, undefined, undefined, { locationId })}
        />
      )}
      {dialog === 'assign_courier' && (
        <BulkAssignCourierDialog
          count={targetIds().length}
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(courierAccountId, mode) =>
            void runBulk(dialog, undefined, undefined, { courierAccountId, mode })
          }
        />
      )}
      {(dialog === 'hold' || dialog === 'cancel') && reasons && (
        <ReasonDialog
          title={
            dialog === 'hold'
              ? `Hold ${targetIds().length} order(s)`
              : `Cancel ${targetIds().length} order(s)`
          }
          intro={
            dialog === 'cancel'
              ? 'Orders that can no longer be cancelled (packed or later) are skipped and listed.'
              : 'Held orders stop moving until they are released.'
          }
          reasons={dialog === 'hold' ? reasons.hold : reasons.cancel}
          confirmLabel={dialog === 'hold' ? 'Hold orders' : 'Cancel orders'}
          danger={dialog === 'cancel'}
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(code, note) => void runBulk(dialog, code, note)}
        />
      )}

      {showHelp && (
        <div className="dialog-backdrop" onClick={() => setShowHelp(false)}>
          <div
            className="dialog card"
            role="dialog"
            aria-label="Keyboard shortcuts"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Keyboard shortcuts</h2>
            <dl className="shortcuts">
              {[
                ['j / k', 'Move down / up'],
                ['x', 'Select the highlighted order'],
                ['o or Enter', 'Open the highlighted order'],
                ['c', 'Confirm selected orders'],
                ['h', 'Hold selected orders'],
                ['a', 'Allocate selected orders (recommended location and courier)'],
                ['p', 'Print (Phase 3)'],
                ['?', 'Show or hide this help'],
              ].map(([k, label]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
            <div className="toolbar">
              <span />
              <button type="button" onClick={() => setShowHelp(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function OrderRow({
  order,
  focused,
  selected,
  location,
  onToggle,
}: {
  order: Order;
  focused: boolean;
  selected: boolean;
  location?: string;
  onToggle: () => void;
}) {
  const open = [
    'received',
    'pending_confirmation',
    'confirmed',
    'on_hold',
    'allocated',
    'packed',
  ].includes(order.status);
  const sla = open
    ? slaText(
        ['received', 'pending_confirmation'].includes(order.status)
          ? (order.processBy ?? order.shipBy)
          : order.shipBy,
      )
    : null;
  const breached = !!order.slaBreached || !!sla?.late;
  const lineCount = order.lineCount ?? order.lines?.length;
  const linesTitle = order.lines
    ?.map((l) => `${l.qtyOrdered} × ${l.sku} ${l.titleSnapshot}`)
    .join('\n');
  const flags: [string, string][] = [];
  if (order.priority) flags.push(['Priority', 'warn']);
  if (order.isB2b) flags.push(['B2B', 'info']);
  if (order.isGift) flags.push(['Gift', 'info']);
  if (order.holdReasonCode)
    flags.push([`Hold: ${order.holdReasonCode.replace(/_/g, ' ')}`, 'warn']);
  if (order.riskBand === 'high') flags.push(['High risk', 'critical']);
  if (order.slaBreached) flags.push(['SLA breached', 'critical']);
  for (const e of order.exceptions ?? []) flags.push([EXCEPTION_LABELS[e] ?? e, 'critical']);
  return (
    <tr className={`${focused ? 'focused' : ''}${selected ? ' selected' : ''}`.trim() || undefined}>
      <td className="check">
        <input
          type="checkbox"
          aria-label={`Select ${order.orderNo}`}
          checked={selected}
          onChange={onToggle}
        />
      </td>
      <td>
        <Link className="mono" to={`/orders/${order.id}`}>
          {order.orderNo}
        </Link>
      </td>
      <td>
        <div className="cell-main">
          <span className="channel-mark" aria-hidden="true">
            {order.channel.slice(0, 2).toUpperCase()}
          </span>{' '}
          {order.channel === 'csv'
            ? 'CSV'
            : order.channel[0].toUpperCase() + order.channel.slice(1)}
        </div>
        {order.channelOrderId && <div className="cell-sub mono">{order.channelOrderId}</div>}
      </td>
      <td className="muted nowrap">{formatDateTime(order.orderDate)}</td>
      <td>
        <div className="cell-main">{order.customerName}</div>
        <div className="cell-sub">
          {order.shippingAddress.city} · {maskPhone(order.customerPhone)}
        </div>
      </td>
      <td className="num" title={linesTitle}>
        {lineCount ?? '—'}
      </td>
      <td className="num">
        <div className="cell-main strong">{formatPaise(order.totalPaise)}</div>
        <span className={`badge pay-${order.paymentMode}`}>
          {PAYMENT_BADGE[order.paymentMode] ?? order.paymentMode}
        </span>
      </td>
      <td>
        <StatusBadge status={order.status} />
      </td>
      <td className="muted">{location ?? '—'}</td>
      <td className="faint" title="Courier and AWB arrive in Phase 3">
        —
      </td>
      <td className={breached ? 'danger nowrap' : 'muted nowrap'}>
        {sla?.text ?? (order.slaBreached ? 'Breached' : '—')}
      </td>
      <td>
        <div className="flags">
          {flags.length === 0 && <span className="faint">—</span>}
          {flags.map(([label, tone]) => (
            <span key={label} className={`flag ${tone}`}>
              {label}
            </span>
          ))}
        </div>
      </td>
      <td className="muted nowrap">{ago(order.updatedAt ?? order.orderDate)}</td>
    </tr>
  );
}
