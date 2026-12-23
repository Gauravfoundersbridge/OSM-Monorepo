import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BulkAllocateToLocationDialog,
  BulkAssignCourierDialog,
} from '../allocation/BulkAllocationDialogs';
import { ErrorList } from '../components/ErrorList';
import { listShipments } from '../shipments/api';
import { ShipmentListItem } from '../shipments/types';
import {
  ListOrdersParams,
  bulkOrderAction,
  errorMessages,
  listOrderExceptions,
  listOrders,
} from './api';
import { DebouncedInput } from './DebouncedInput';
import { useReasons } from './reasons';
import { isSampleId, sampleBulkAction, sampleDataEnabled, sampleOrderList } from './sampleOrders';
import { ReasonDialog, SampleBanner } from './shared';
import { riskTone } from '../risk/helpers';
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
const HINT_KEY = 'oms.orders.hintHidden';
const DENSITY_KEY = 'oms.orders.density';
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
  'risk',
  'confirm',
] as const;
const COLUMNS_KEY = 'oms.orders.optionalColumns';
/** Optional list columns (§5.1): off by default, remembered per browser. */
const OPTIONAL_COLUMNS = [
  ['margin', 'Expected margin'],
  ['invoice', 'Invoice no'],
] as const;
type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number][0];

const CHANNEL_OPTIONS = ['shopify', 'amazon', 'flipkart', 'myntra', 'manual', 'csv', 'api'];

const SORTS: [string, string][] = [
  ['-order_date', 'Newest first'],
  ['order_date', 'Oldest first'],
  ['sla', 'SLA: least time left'],
  ['-total_paise', 'Amount: high to low'],
  ['total_paise', 'Amount: low to high'],
];

/**
 * The work queues an ops team clears through the day. Each maps onto the list API; the Status
 * filter reaches every other status (§5.1 tabs).
 */
const QUICK_TABS: {
  key: string;
  label: string;
  statusIn?: string;
  cod?: boolean;
  hint?: string;
}[] = [
  { key: '', label: 'All' },
  {
    key: 'to_confirm',
    label: 'To confirm',
    statusIn: 'received,pending_confirmation',
    hint: 'Received or waiting for the customer to confirm',
  },
  {
    key: 'risky_cod',
    label: 'Risky COD',
    statusIn: 'received,pending_confirmation',
    cod: true,
    hint: 'Cash-on-delivery orders not yet confirmed, with their RTO risk score.',
  },
  {
    key: 'verify',
    label: 'Verify',
    statusIn: 'pending_confirmation',
    hint: 'Medium-risk orders waiting for the customer on WhatsApp and high-risk orders to verify by call',
  },
  { key: 'exceptions', label: 'Exceptions', hint: 'Orders that need a fix before they can move' },
  {
    key: 'ready_to_ship',
    label: 'Ready to ship',
    statusIn: 'allocated,packed',
    hint: 'Allocated to a warehouse and courier, or packed',
  },
  { key: 'shipped', label: 'Shipped' },
];
const QUICK = new Map(QUICK_TABS.map((t) => [t.key, t]));
const STATUS_OPTIONS = ORDER_TABS.filter((t) => t.key && t.key !== 'exceptions');

interface SavedView {
  name: string;
  query: string;
}

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private mode): the choice lasts for this visit only.
  }
}
function readViews(): SavedView[] {
  try {
    const parsed: unknown = JSON.parse(readStore(VIEWS_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as SavedView[]) : [];
  } catch {
    return [];
  }
}

const rupeesToPaise = (value: string | null) =>
  value && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : undefined;
const bool = (value: string | null) => (value === '1' ? true : value === '0' ? false : undefined);
const isoDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DATE_PRESETS: [string, string, number][] = [
  ['today', 'Date: today', 0],
  ['7d', 'Last 7 days', 6],
  ['30d', 'Last 30 days', 29],
];

/** URL → API query (contract: GET /v1/orders filters). */
function toListParams(params: URLSearchParams): ListOrdersParams {
  const tab = params.get('tab') ?? '';
  const quick = QUICK.get(tab);
  return {
    status: !quick && tab ? (tab as OrderStatus) : tab === 'shipped' ? 'shipped' : undefined,
    statusIn: quick?.statusIn,
    search: params.get('q') || undefined,
    paymentMode: quick?.cod
      ? 'cod'
      : ((params.get('payment') || undefined) as ListOrdersParams['paymentMode']),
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
    riskBand: (params.get('risk') || undefined) as ListOrdersParams['riskBand'],
    confirmationStatus: (params.get('confirm') ||
      undefined) as ListOrdersParams['confirmationStatus'],
    sort: params.get('sort') || '-order_date',
  };
}

const PAYMENT_LABEL: Record<string, string> = {
  cod: 'COD',
  prepaid: 'Prepaid',
  credit: 'Credit',
  partial: 'Partial',
};
const channelName = (c: string) =>
  c === 'csv' ? 'CSV' : c === 'api' ? 'API' : c[0].toUpperCase() + c.slice(1);

/** Orders list (§5.1) in the client's design: work-queue tabs, filter chips, bulk bar. */
export function OrdersListPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') ?? (params.get('status') || '');
  const queryKey = params.toString();
  const listParams = useMemo(() => toListParams(params), [queryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFilters = FILTER_KEYS.some((k) => params.get(k));

  const [data, setData] = useState<OrderPage | null>(null);
  const [exceptionCount, setExceptionCount] = useState<number | null>(null);
  const [riskyCount, setRiskyCount] = useState<number | null>(null);
  const [shipments, setShipments] = useState<Record<string, ShipmentListItem>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [newOrders, setNewOrders] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState(-1);
  const [dialog, setDialog] = useState<BulkAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<(BulkResult & { action: string }) | null>(null);
  const [views, setViews] = useState<SavedView[]>(readViews);
  const [naming, setNaming] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [notice, setNotice] = useState('');
  const [showMore, setShowMore] = useState(
    ['source', 'priority', 'b2b', 'min', 'max', 'tag'].some((k) => params.get(k)),
  );
  const [hint, setHint] = useState(readStore(HINT_KEY) !== '1');
  const [compact, setCompact] = useState(readStore(DENSITY_KEY) === 'compact');
  const [columns, setColumns] = useState<Set<OptionalColumn>>(
    () =>
      new Set(
        (readStore(COLUMNS_KEY) ?? '')
          .split(',')
          .filter((c): c is OptionalColumn => OPTIONAL_COLUMNS.some(([k]) => k === c)),
      ),
  );
  const toggleColumn = (key: OptionalColumn) =>
    setColumns((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeStore(COLUMNS_KEY, [...next].join(','));
      return next;
    });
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
        const empty =
          page.items.length === 0 && (all === 0 || exceptionsTab) && !hasFilters && !tab;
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
    const rest = { ...listParams, status: undefined, statusIn: undefined };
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
    listOrders({
      ...rest,
      statusIn: QUICK.get('risky_cod')!.statusIn,
      paymentMode: 'cod',
      limit: 1,
    })
      .then((page) => active && setRiskyCount(page.total))
      .catch(() => active && setRiskyCount(null));
    return () => {
      active = false;
    };
  }, [fetchPage, listParams, reloadKey]);

  // Courier and shipment progress per order (one call; orders hold no courier of their own).
  useEffect(() => {
    let active = true;
    listShipments({ limit: 500, sort: '-createdAt' })
      .then((page) => {
        if (!active) return;
        const byOrder: Record<string, ShipmentListItem> = {};
        for (const s of page.items) if (!byOrder[s.orderId]) byOrder[s.orderId] = s;
        setShipments(byOrder);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [reloadKey]);

  // Live updates (§5.1): refresh counts every 30 s; the footer offers new orders.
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
  const sumOf = (list?: string) =>
    (list ?? '').split(',').reduce((n, s) => n + (statusFacets[s] ?? 0), 0);
  const countFor = (key: string): number | null => {
    if (key === '') return allCount;
    if (key === 'exceptions') return exceptionCount;
    if (key === 'risky_cod') return riskyCount;
    const quick = QUICK.get(key);
    if (quick?.statusIn) return sumOf(quick.statusIn);
    return statusFacets[key] ?? 0;
  };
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
      'Courier',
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
        shipments[o.id]?.courierLabel ?? '',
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

  // Keyboard shortcuts (§5.1): j k move, x select, c confirm, h hold, a allocate, Esc clear, ? help.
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
    } else if (key === 'Escape' && selected.size) setSelected(new Set());
    else if (key === 'c') startBulk('confirm');
    else if (key === 'h') startBulk('hold');
    else if (key === 'a') startBulk('allocate');
    else if (key === 'p') setNotice('Labels print from Shipments: select shipments, then Labels.');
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
    writeStore(VIEWS_KEY, JSON.stringify(next));
    setNaming(null);
  }

  function deleteView(name: string) {
    const next = views.filter((v) => v.name !== name);
    setViews(next);
    writeStore(VIEWS_KEY, JSON.stringify(next));
  }

  const datePreset =
    DATE_PRESETS.find(
      ([, , days]) => params.get('from') === isoDay(days) && !params.get('to'),
    )?.[0] ?? (params.get('from') || params.get('to') ? 'custom' : '');
  const moreCount = ['source', 'priority', 'b2b', 'min', 'max', 'tag'].filter((k) =>
    params.get(k),
  ).length;
  const statusTab = QUICK.has(tab) || tab === '' ? '' : tab;
  const sel = selected.size;
  const first = items.length ? 1 : 0;

  return (
    <div className={compact ? 'compact' : undefined}>
      <div className="op-head">
        <div>
          <div className="op-title">
            <h1>Orders</h1>
            <button
              type="button"
              className="op-help"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={() => setShowHelp(true)}
            >
              ?
            </button>
          </div>
          <p>
            Every order from every channel, in one list. Confirm risky COD, fix exceptions, then
            ship — the rest moves on its own.
          </p>
        </div>
        <div className="op-actions">
          <Link className="button" to="/orders/import">
            Import
          </Link>
          <button type="button" disabled={!items.length} onClick={exportCsv}>
            Export
          </button>
          <Link className="button primary" to="/orders/new">
            + New order
          </Link>
        </div>
      </div>

      {hint && (
        <div className="op-hint" role="note">
          <span className="op-hint-icon" aria-hidden="true">
            ?
          </span>
          <div className="grow">
            <strong>New here?</strong> Amber rows need a person: confirm COD orders, fix exceptions.
            Everything allocated moves on by itself. Press <kbd>?</kbd> for shortcuts.
          </div>
          <button type="button" onClick={() => setHint(false)}>
            Got it
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              writeStore(HINT_KEY, '1');
              setHint(false);
            }}
          >
            Don&apos;t show again
          </button>
        </div>
      )}

      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      <div className="op-tabs">
        <div className="op-tabs" role="tablist" aria-label="Order status" style={{ margin: 0 }}>
          {QUICK_TABS.map((t) => {
            const count = countFor(t.key);
            const active = tab === t.key;
            return (
              <button
                key={t.key || 'all'}
                type="button"
                role="tab"
                title={t.hint}
                aria-selected={active}
                className={`op-tab${active ? ' active' : ''}`}
                onClick={() => update({ tab: t.key })}
              >
                {t.label}{' '}
                <span className="n">{count === null ? '–' : count.toLocaleString('en-IN')}</span>
              </button>
            );
          })}
        </div>
        {views.map((view) => (
          <span key={view.name} className="op-save-form">
            <button
              type="button"
              className={`op-tab view${view.query === queryKey ? ' active' : ''}`}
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
          <button type="button" className="ghost op-save" onClick={() => setNaming('')}>
            + Save view
          </button>
        ) : (
          <form
            className="op-save-form"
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

      <div className="op-filters" aria-label="Filters">
        {params.get('q') && (
          <span className="chip-search">
            Search: {params.get('q')}
            <button type="button" aria-label="Clear search" onClick={() => update({ q: '' })}>
              ×
            </button>
          </span>
        )}
        <select
          aria-label="Order date"
          className={`chip-select${datePreset ? ' on' : ''}`}
          value={datePreset === 'custom' ? 'custom' : datePreset}
          onChange={(e) => {
            const preset = DATE_PRESETS.find(([k]) => k === e.target.value);
            if (preset) update({ from: isoDay(preset[2]), to: '' });
            else if (e.target.value === 'custom') setShowMore(true);
            else update({ from: '', to: '' });
          }}
        >
          <option value="">Date: any</option>
          {DATE_PRESETS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
          <option value="custom">Custom range…</option>
        </select>
        <select
          aria-label="Channel"
          className={`chip-select${params.get('channel') ? ' on' : ''}`}
          value={params.get('channel') ?? ''}
          onChange={(e) => update({ channel: e.target.value })}
        >
          <option value="">Channel</option>
          {CHANNEL_OPTIONS.map((c) => (
            <option key={c} value={c}>
              {c === 'csv' ? 'CSV import' : channelName(c)}
            </option>
          ))}
        </select>
        <select
          aria-label="Payment mode"
          className={`chip-select${params.get('payment') ? ' on' : ''}`}
          value={params.get('payment') ?? ''}
          disabled={tab === 'risky_cod'}
          onChange={(e) => update({ payment: e.target.value })}
        >
          <option value="">Payment</option>
          <option value="prepaid">Prepaid</option>
          <option value="cod">Cash on delivery</option>
          <option value="credit">Credit (B2B)</option>
          <option value="partial">Partial</option>
        </select>
        <select
          aria-label="Status"
          className={`chip-select${statusTab ? ' on' : ''}`}
          value={statusTab}
          onChange={(e) => update({ tab: e.target.value })}
        >
          <option value="">Status</option>
          {STATUS_OPTIONS.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label} ({(statusFacets[t.key] ?? 0).toLocaleString('en-IN')})
            </option>
          ))}
        </select>
        <select
          aria-label="SLA breached"
          className={`chip-select${params.get('sla') ? ' on' : ''}`}
          value={params.get('sla') ?? ''}
          onChange={(e) => update({ sla: e.target.value })}
        >
          <option value="">SLA</option>
          <option value="breached">SLA breached</option>
          <option value="risk">At risk (due within 2 h)</option>
          <option value="ok">Within SLA</option>
        </select>
        <select
          aria-label="Risk band"
          className={`chip-select${params.get('risk') ? ' on' : ''}`}
          value={params.get('risk') ?? ''}
          onChange={(e) => update({ risk: e.target.value })}
        >
          <option value="">Risk</option>
          <option value="high">High risk</option>
          <option value="medium">Medium risk</option>
          <option value="low">Low risk</option>
        </select>
        <select
          aria-label="Confirmation"
          className={`chip-select${params.get('confirm') ? ' on' : ''}`}
          value={params.get('confirm') ?? ''}
          onChange={(e) => update({ confirm: e.target.value })}
        >
          <option value="">Confirmation</option>
          <option value="awaiting_customer">Awaiting customer (WhatsApp)</option>
          <option value="desk_call">Verify by call</option>
        </select>
        <DebouncedInput
          aria-label="Pincode"
          className={`chip-input${params.get('pincode') ? ' on' : ''}`}
          inputMode="numeric"
          maxLength={6}
          placeholder="Pincode"
          value={params.get('pincode') ?? ''}
          onCommit={(v) => update({ pincode: v })}
        />
        <select
          aria-label="Sort"
          className="chip-select"
          value={params.get('sort') ?? '-order_date'}
          onChange={(e) => update({ sort: e.target.value === '-order_date' ? '' : e.target.value })}
        >
          {SORTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`chip-btn${moreCount ? ' on' : ''}`}
          aria-expanded={showMore}
          onClick={() => setShowMore((s) => !s)}
        >
          More filters{moreCount ? ` · ${moreCount}` : ''}
        </button>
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
            Clear all
          </button>
        )}
        <span className="note">Filters are saved with the view</span>
      </div>

      {showMore && (
        <div className="op-panel" aria-label="More filters">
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
            Tag
            <DebouncedInput value={params.get('tag') ?? ''} onCommit={(v) => update({ tag: v })} />
          </label>
        </div>
      )}

      {sel > 0 && (
        <div className="op-bulk" aria-label="Bulk actions">
          <span className="count">{sel} selected</span>
          <span className="sep">·</span>
          <button
            type="button"
            disabled
            title="Needs the WhatsApp BSP account and the confirmation flow (Phase 9)"
          >
            Confirm on WhatsApp
          </button>
          <button type="button" disabled={busy} onClick={() => startBulk('confirm')}>
            Confirm
          </button>
          <button
            type="button"
            disabled={busy}
            title="Allocates each confirmed order to its recommended location and courier"
            onClick={() => startBulk('allocate')}
          >
            Allocate courier
          </button>
          <button type="button" disabled={busy} onClick={() => startBulk('assign_courier')}>
            Assign courier
          </button>
          <button type="button" disabled={busy} onClick={() => startBulk('hold')}>
            Hold
          </button>
          <button type="button" disabled={busy} onClick={() => startBulk('release')}>
            Release
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => startBulk('allocate_to_location')}
          >
            To location…
          </button>
          <button type="button" className="quiet" disabled={busy} onClick={exportCsv}>
            Export
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => startBulk('cancel')}
          >
            Cancel orders
          </button>
          <button type="button" className="quiet" onClick={() => setSelected(new Set())}>
            Clear
          </button>
          <span className="esc">Esc to clear</span>
        </div>
      )}

      {bulkResult && (
        <div className="bulk-result card" role="region" aria-label="Bulk action results">
          <div className="card-head">
            <strong>
              {bulkResult.action[0].toUpperCase() + bulkResult.action.slice(1).replace(/_/g, ' ')}:{' '}
              {bulkResult.succeeded} done, {bulkResult.failed} not changed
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

      <section className="op-table">
        {data && items.length === 0 ? (
          <div className="op-empty">
            <strong>No orders here</strong>
            {hasFilters || tab
              ? 'Nothing matches this queue and these filters.'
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
                  <th>Order</th>
                  <th>Customer · pincode</th>
                  <th>Channel</th>
                  <th className="num">Items</th>
                  <th className="num">Amount</th>
                  <th>Payment</th>
                  <th>RTO risk</th>
                  {columns.has('margin') && <th className="num">Exp. margin</th>}
                  {columns.has('invoice') && <th>Invoice no</th>}
                  <th>Status</th>
                  <th>Courier</th>
                </tr>
              </thead>
              <tbody>
                {!data &&
                  Array.from({ length: 8 }, (_, i) => (
                    <tr key={i}>
                      <td colSpan={10 + columns.size}>
                        <div className="skeleton" style={{ height: 18 }} />
                      </td>
                    </tr>
                  ))}
                {items.map((order, index) => (
                  <OrderRow
                    key={order.id}
                    order={order}
                    shipment={shipments[order.id]}
                    columns={columns}
                    focused={index === focus}
                    selected={selected.has(order.id)}
                    onToggle={() => toggle(order.id)}
                    onOpen={() => navigate(`/orders/${order.id}`)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="op-foot">
          <span>
            {data ? (
              <>
                {first}–{items.length} of {data.total.toLocaleString('en-IN')} ·{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    writeStore(DENSITY_KEY, compact ? 'comfortable' : 'compact');
                    setCompact((c) => !c);
                  }}
                >
                  density: {compact ? 'compact' : 'comfortable'}
                </button>
                {OPTIONAL_COLUMNS.map(([key, label]) => (
                  <span key={key}>
                    {' · '}
                    <button type="button" className="link" onClick={() => toggleColumn(key)}>
                      {columns.has(key)
                        ? `hide ${label.toLowerCase()}`
                        : `show ${label.toLowerCase()}`}
                    </button>
                  </span>
                ))}
                {data.nextCursor && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="link"
                      onClick={loadMore}
                      disabled={loadingMore}
                    >
                      {loadingMore ? 'Loading…' : 'Load more'}
                    </button>
                  </>
                )}
              </>
            ) : (
              'Loading…'
            )}
          </span>
          {!sample && (
            <span className="live">
              <i aria-hidden="true" />
              {newOrders > 0 ? (
                <button type="button" className="link" onClick={() => setReloadKey((k) => k + 1)}>
                  Live: {newOrders} new {newOrders === 1 ? 'order' : 'orders'} since you opened this
                  (click to load)
                </button>
              ) : (
                'Live: counts refresh every 30 s'
              )}
            </span>
          )}
        </div>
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
                ['⌘K', 'Search orders'],
                ['j / k', 'Move down / up'],
                ['x', 'Select the highlighted order'],
                ['o or Enter', 'Open the highlighted order'],
                ['c', 'Confirm selected orders'],
                ['h', 'Hold selected orders'],
                ['a', 'Allocate selected orders (recommended location and courier)'],
                ['Esc', 'Clear the selection'],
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
    </div>
  );
}

type Tone = 'amber' | 'green' | 'purple' | 'red' | 'grey';

/** One pill per row: the order's state, or its shipment's once it has left the warehouse. */
function statusPill(order: Order, shipment?: ShipmentListItem): [string, Tone] {
  const exception = order.exceptions?.[0];
  if (exception)
    return [
      `Exception · ${(EXCEPTION_LABELS[exception] ?? exception).toLowerCase().replace('invalid ', '')}`,
      'red',
    ];
  if (shipment && ['shipped', 'delivered', 'rto'].includes(order.status)) {
    switch (shipment.status) {
      case 'ndr':
        return [shipment.attempts > 1 ? `NDR · attempt ${shipment.attempts}` : 'NDR', 'red'];
      case 'out_for_delivery':
        return ['Out for delivery', 'purple'];
      case 'picked_up':
      case 'in_transit':
        return ['In transit', 'purple'];
      case 'rto_initiated':
      case 'rto_in_transit':
        return ['RTO in transit', 'red'];
      case 'rto_delivered':
        return ['RTO delivered', 'red'];
      case 'lost':
      case 'damaged':
        return [shipment.status === 'lost' ? 'Lost' : 'Damaged', 'red'];
      default:
        break;
    }
  }
  switch (order.status) {
    case 'received':
    case 'pending_confirmation':
      return ['To confirm', 'amber'];
    case 'on_hold':
      return [
        order.holdReasonCode ? `On hold · ${order.holdReasonCode.replace(/_/g, ' ')}` : 'On hold',
        'amber',
      ];
    case 'confirmed':
      return ['Confirmed', 'green'];
    case 'allocated':
      return ['Ready to ship', 'green'];
    case 'packed':
      return ['Packed', 'green'];
    case 'shipped':
      return ['Shipped', 'purple'];
    case 'delivered':
      return ['Delivered', 'green'];
    case 'rto':
      return ['RTO', 'red'];
    case 'returned':
      return ['Returned', 'grey'];
    case 'completed':
      return ['Completed', 'grey'];
    case 'cancelled':
      return ['Cancelled', 'grey'];
    default:
      return [order.status, 'grey'];
  }
}

function OrderRow({
  order,
  shipment,
  columns,
  focused,
  selected,
  onToggle,
  onOpen,
}: {
  order: Order;
  shipment?: ShipmentListItem;
  columns: Set<OptionalColumn>;
  focused: boolean;
  selected: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const units = order.unitCount ?? order.lineCount ?? order.lines?.length;
  const linesTitle = order.lines
    ?.map((l) => `${l.qtyOrdered} × ${l.sku} ${l.titleSnapshot}`)
    .join('\n');
  const [label, tone] = statusPill(order, shipment);
  const score = order.riskScore;
  const band = riskTone(order.riskBand, score);
  const firstName = order.customerName.split(' ');
  const shortName =
    firstName.length > 1
      ? `${firstName[0]} ${firstName[firstName.length - 1][0]}.`
      : order.customerName;
  return (
    <tr
      className={`${focused ? 'focused' : ''}${selected ? ' selected' : ''}`.trim() || undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, input, button, label')) return;
        onOpen();
      }}
    >
      <td className="check">
        <input
          type="checkbox"
          aria-label={`Select ${order.orderNo}`}
          checked={selected}
          onChange={onToggle}
        />
      </td>
      <td>
        <Link className="op-order" to={`/orders/${order.id}`}>
          {order.orderNo}
        </Link>
        {order.priority && (
          <span className="spill amber" style={{ marginLeft: 8, height: 20, fontSize: 11.5 }}>
            Priority
          </span>
        )}
      </td>
      <td
        className="op-cust"
        title={`${order.customerName} · ${order.shippingAddress.city} ${order.shippingAddress.pincode}`}
      >
        {shortName} ·{' '}
        <span className="pin">
          {order.isB2b ? 'B2B' : `${order.shippingAddress.city} ${order.shippingAddress.pincode}`}
        </span>
      </td>
      <td>
        <span className={`chan ${order.channel}`}>
          <i aria-hidden="true" />
          {channelName(order.channel)}
        </span>
      </td>
      <td className="num" title={linesTitle}>
        {units ?? '—'}
      </td>
      <td className="num amount">
        {order.totalPaise % 100 === 0
          ? `₹${(order.totalPaise / 100).toLocaleString('en-IN')}`
          : formatPaise(order.totalPaise)}
      </td>
      <td>
        <span className={`pay ${order.paymentMode}`}>
          {PAYMENT_LABEL[order.paymentMode] ?? order.paymentMode}
        </span>
      </td>
      <td>
        {band === 'none' ? (
          <span className="risk none" title="Not scored yet">
            —
          </span>
        ) : (
          <span className={`risk ${band}`} title={order.riskReasons?.join(', ')}>
            <span className="bar">
              <i style={{ width: `${Math.min(100, Math.max(4, score ?? 0))}%` }} />
            </span>
            {score}
          </span>
        )}
        {(order.confirmationStatus === 'awaiting_customer' ||
          order.confirmationStatus === 'desk_call') && (
          <span
            className="spill amber"
            style={{ marginLeft: 6, height: 20, fontSize: 11.5 }}
            title={
              order.confirmationStatus === 'desk_call'
                ? 'Verify by call'
                : 'Waiting for the customer to confirm on WhatsApp'
            }
          >
            {order.confirmationStatus === 'desk_call' ? 'Call' : 'WhatsApp'}
          </span>
        )}
      </td>
      {columns.has('margin') && (
        <td className={`num${(order.expectedMarginPaise ?? 0) < 0 ? ' danger' : ''}`}>
          {order.expectedMarginPaise == null ? '—' : formatPaise(order.expectedMarginPaise)}
        </td>
      )}
      {columns.has('invoice') && (
        <td className="mono">
          {order.invoiceId && order.invoiceNo ? (
            <Link to={`/orders/invoices/${order.invoiceId}`}>{order.invoiceNo}</Link>
          ) : (
            (order.invoiceNo ?? '—')
          )}
        </td>
      )}
      <td>
        <span className={`spill ${tone}`}>{label}</span>
        {order.slaBreached && !['delivered', 'cancelled', 'completed'].includes(order.status) && (
          <span className="spill red" style={{ marginLeft: 6, height: 20, fontSize: 11.5 }}>
            SLA
          </span>
        )}
      </td>
      <td className="op-courier" title={shipment?.courierLabel}>
        {shipment
          ? shipment.courierLabel.replace(/\s+(surface|air|express|standard|economy)$/i, '')
          : '—'}
      </td>
    </tr>
  );
}
