import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { listNdrCases } from '../ndr/api';
import { SCREENS } from '../oms/screens';
import { listOrderExceptions, listOrders } from '../orders/api';
import { BrandSwitcher } from './BrandSwitcher';
import {
  AlertIcon,
  BellIcon,
  BookIcon,
  BoxIcon,
  CartIcon,
  ChartIcon,
  ChevronLeft,
  ChevronRight,
  GridIcon,
  HelpIcon,
  HomeIcon,
  MenuIcon,
  PlugIcon,
  PlusIcon,
  ReturnIcon,
  ScaleIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  TruckIcon,
  UsersIcon,
  WarehouseIcon,
} from './shellIcons';

type Counts = Record<string, number | undefined>;
type Tone = 'critical' | 'warn' | undefined;
interface NavLeaf {
  to: string;
  label: string;
  countKey?: string;
  tone?: Tone;
}
interface NavGroup {
  key: string;
  label: string;
  icon: (p: { size?: number }) => JSX.Element;
  to?: string;
  badgeKey?: string;
  items?: NavLeaf[];
}

/** Order Management map, grouped the way an ops team works through the day. */
const NAV: NavGroup[] = [
  { key: 'dashboard', label: 'Dashboard', icon: GridIcon, to: '/orders' },
  {
    key: 'orders',
    label: 'Orders',
    icon: CartIcon,
    items: [
      { to: '/orders/all', label: 'All orders', countKey: 'all' },
      { to: '/orders/all?tab=to_confirm', label: 'To confirm', countKey: 'to_confirm' },
      {
        to: '/orders/all?tab=risky_cod',
        label: 'Risky COD',
        countKey: 'risky_cod',
        tone: 'critical',
      },
      {
        to: '/orders/all?tab=exceptions',
        label: 'Exceptions',
        countKey: 'exceptions',
        tone: 'critical',
      },
      { to: '/orders/all?tab=verify', label: 'Verify COD' },
      { to: '/orders/all?tab=cancelled', label: 'Cancelled', countKey: 'cancelled' },
      { to: '/orders/invoices', label: 'Invoices' },
      { to: '/orders/sla', label: 'SLA breaches' },
    ],
  },
  {
    key: 'shipments',
    label: 'Shipments',
    icon: TruckIcon,
    items: [
      { to: '/orders/shipments', label: 'All shipments' },
      { to: '/orders/shipments/manifests', label: 'Manifests' },
      { to: '/orders/shipments/pickups', label: 'Pickups' },
      { to: '/orders/tracking', label: 'Tracking' },
      { to: '/orders/tracking/notifications', label: 'Notifications' },
      { to: '/orders/tracking/settings', label: 'Tracking page' },
    ],
  },
  {
    key: 'ndr',
    label: 'NDR',
    icon: AlertIcon,
    badgeKey: 'ndr',
    items: [
      { to: '/orders/ndr', label: 'Workbench', countKey: 'ndr' },
      { to: '/orders/settings/ndr', label: 'NDR rules' },
    ],
  },
  {
    key: 'returns',
    label: 'Returns & refunds',
    icon: ReturnIcon,
    items: [
      { to: '/orders/returns', label: 'Returns' },
      { to: '/orders/returns/rto', label: 'RTO' },
      { to: '/orders/refunds', label: 'Refunds' },
      { to: '/orders/settings/returns', label: 'Return rules' },
    ],
  },
  { key: 'customers', label: 'Customers', icon: UsersIcon, to: '/orders/customers' },
  {
    key: 'channels',
    label: 'Channels',
    icon: PlugIcon,
    items: [
      { to: '/orders/channels', label: 'Connections' },
      { to: '/orders/channels/listings', label: 'Listings' },
      { to: '/orders/channels/inventory', label: 'Inventory sync' },
    ],
  },
  {
    key: 'couriers',
    label: 'Couriers',
    icon: BoxIcon,
    items: [
      { to: '/orders/couriers', label: 'Courier accounts' },
      { to: '/orders/couriers/pickup-locations', label: 'Pickup locations' },
      { to: '/orders/couriers/rate-cards', label: 'Rate cards' },
      { to: '/orders/couriers/rate-calculator', label: 'Rate calculator' },
      { to: '/orders/couriers/serviceability', label: 'Serviceability' },
      { to: '/orders/couriers/rules', label: 'Allocation rules' },
      { to: '/orders/couriers/performance', label: 'Performance' },
    ],
  },
  { key: 'reports', label: 'Reports', icon: ChartIcon, to: '/orders/reports' },
  {
    key: 'settings',
    label: 'Settings',
    icon: SettingsIcon,
    items: [
      { to: '/orders/settings', label: 'Order settings' },
      { to: '/orders/settings/confirmation', label: 'Confirmation & risk' },
      { to: '/orders/settings/holds', label: 'Holds' },
      { to: '/orders/settings/allocation', label: 'Allocation' },
      { to: '/orders/settings/cancellation', label: 'Cancellation' },
      { to: '/orders/settings/sla', label: 'SLA' },
      { to: '/orders/settings/ndr', label: 'NDR' },
      { to: '/orders/settings/returns', label: 'Returns' },
      { to: '/orders/settings/refunds', label: 'Refunds' },
      { to: '/orders/settings/rto', label: 'RTO' },
      { to: '/orders/settings/invoicing', label: 'Invoicing' },
      { to: '/orders/settings/packaging', label: 'Packaging' },
      { to: '/orders/settings/pricing', label: 'Expected values' },
      { to: '/orders/settings/notifications', label: 'Notifications' },
      { to: '/orders/settings/developer', label: 'API keys & webhooks' },
      { to: '/orders/stock-stub', label: 'Stock (until WMS)' },
      { to: '/system-health', label: 'System health' },
    ],
  },
];

const TITLES: [RegExp, string][] = [
  [/^\/orders\/?$/, 'Dashboard'],
  [/^\/orders\/all/, 'All orders'],
  [/^\/orders\/new/, 'Create order'],
  [/^\/orders\/import/, 'Bulk import'],
  [/^\/orders\/exceptions/, 'Exceptions'],
  [/^\/orders\/couriers\/rate-calculator/, 'Rate calculator'],
  [/^\/orders\/couriers\/rules/, 'Allocation rules'],
  [/^\/orders\/couriers\/performance/, 'Courier performance'],
  [/^\/orders\/settings\/allocation/, 'Allocation settings'],
  [/^\/orders\/settings\/sla/, 'SLA settings'],
  [/^\/orders\/settings\/ndr/, 'NDR settings'],
  [/^\/orders\/settings\/returns/, 'Return settings'],
  [/^\/orders\/settings\/refunds/, 'Refund settings'],
  [/^\/orders\/settings\/rto/, 'RTO settings'],
  [/^\/orders\/settings\/confirmation/, 'Confirmation and risk'],
  [/^\/orders\/settings\/holds/, 'Hold settings'],
  [/^\/orders\/settings\/cancellation/, 'Cancellation settings'],
  [/^\/orders\/settings\/invoicing/, 'Invoice settings'],
  [/^\/orders\/settings\/packaging/, 'Packaging settings'],
  [/^\/orders\/settings\/pricing/, 'Expected value settings'],
  [/^\/orders\/settings\/notifications/, 'Notification settings'],
  [/^\/orders\/settings\/developer/, 'Developer settings'],
  [/^\/orders\/reports\/[^/]+/, 'Report'],
  [/^\/orders\/invoices\/?$/, 'Invoices'],
  [/^\/orders\/invoices\/[^/]+/, 'Invoice'],
  [/^\/orders\/returns\/rto\/?$/, 'RTO'],
  [/^\/orders\/returns\/[^/]+/, 'Return record'],
  [/^\/orders\/refunds\/[^/]+/, 'Refund record'],
  [/^\/orders\/ndr\/[^/]+/, 'NDR record'],
  [/^\/orders\/ndr\/?$/, 'NDR workbench'],
  [/^\/orders\/sla\/?$/, 'SLA breaches'],
  [/^\/orders\/stock-stub/, 'Stock (WMS stand-in)'],
  [/^\/orders\/couriers\/pickup-locations/, 'Pickup locations'],
  [/^\/orders\/shipments\/manifests\/[^/]+/, 'Manifest'],
  [/^\/orders\/tracking\/notifications/, 'Notifications'],
  [/^\/orders\/tracking\/settings/, 'Tracking page'],
  [/^\/orders\/tracking/, 'Tracking'],
  [/^\/orders\/couriers\/rate-cards\/[^/]+/, 'Rate card'],
  ...SCREENS.map((s): [RegExp, string] => [new RegExp(`^/orders/${s.path}/?$`), s.title]),
  [/^\/orders\/shipments\/[^/]+/, 'Shipment'],
  [/^\/orders\/[^/]+/, 'Order details'],
  [/^\/system-health/, 'System health'],
];

/** Modules of the platform; each button opens that module (one address for the whole product). */
const DOCK: {
  key: string;
  label: string;
  icon: (p: { size?: number }) => JSX.Element;
  to?: string;
}[] = [
  { key: 'home', label: 'Home', icon: HomeIcon, to: '/' },
  { key: 'orders', label: 'Orders', icon: CartIcon, to: '/orders/all' },
  { key: 'warehouse', label: 'Warehouse', icon: WarehouseIcon, to: '/warehouse' },
  { key: 'books', label: 'Books', icon: BookIcon, to: '/accounting' },
  { key: 'recon', label: 'Recon', icon: ScaleIcon, to: '/reconciliation' },
  { key: 'ai', label: 'AI', icon: SparkIcon, to: '/analytics' },
  { key: 'settings', label: 'Settings', icon: SettingsIcon, to: '/orders/settings' },
];

const COLLAPSE_KEY = 'oms.shell.sidebar';
/** The person's own choice ('rail' | 'full'); unset means "follow the screen width". */
const readSidebarPref = (): string | null => {
  try {
    return localStorage.getItem(COLLAPSE_KEY);
  } catch {
    return null;
  }
};
/** Below this width the full sidebar costs the orders table its last columns. */
const NARROW_QUERY = '(max-width: 1359px)';
const matchNarrow = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_QUERY).matches
    : false;

const ALL_TARGETS = NAV.flatMap((g) => (g.to ? [g.to] : (g.items ?? []).map((i) => i.to)));

/**
 * The one nav target for the current page: list views match on their `tab`, other pages on the
 * longest path prefix (so a rate card highlights "Rate cards", not "Courier accounts").
 */
function activeTarget(pathname: string, search: string): string | undefined {
  const path = pathname.replace(/\/$/, '') || '/';
  if (path === '/orders') return '/orders';
  if (path === '/orders/all') {
    const tab = new URLSearchParams(search).get('tab') ?? '';
    return (
      ALL_TARGETS.find((t) => t === (tab ? `/orders/all?tab=${tab}` : '/orders/all')) ??
      '/orders/all'
    );
  }
  if (/^\/orders\/[0-9a-f-]{36}$/i.test(path)) return '/orders/all';
  return ALL_TARGETS.filter((t) => !t.includes('?') && t !== '/orders')
    .filter((t) => path === t || path.startsWith(`${t}/`))
    .sort((a, b) => b.length - a.length)[0];
}

function groupOf(target: string | undefined): NavGroup | undefined {
  if (!target) return undefined;
  return NAV.find((g) => g.to === target || (g.items ?? []).some((i) => i.to === target));
}

const fmt = (n: number | undefined) =>
  n === undefined ? '' : n >= 1000 ? n.toLocaleString('en-IN') : String(n);

export function AppShell(): JSX.Element {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [drawer, setDrawer] = useState(false);
  const [pref, setPref] = useState<string | null>(readSidebarPref);
  const [narrow, setNarrow] = useState(matchNarrow);
  const collapsed = pref ? pref === 'rail' : narrow;
  const [counts, setCounts] = useState<Counts>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const target = activeTarget(pathname, search);
  const activeGroup = groupOf(target);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(['orders', ...(activeGroup ? [activeGroup.key] : [])]),
  );

  useEffect(() => setDrawer(false), [pathname, search]);
  useEffect(() => {
    if (activeGroup)
      setOpen((prev) => (prev.has(activeGroup.key) ? prev : new Set(prev).add(activeGroup.key)));
  }, [activeGroup]);

  // Sidebar counts: refreshed on navigation so they follow the work being done.
  useEffect(() => {
    let live = true;
    const set = (patch: Counts) => live && setCounts((c) => ({ ...c, ...patch }));
    listOrders({ limit: 1 })
      .then((p) => {
        const s = p.facets.status ?? {};
        set({
          all: Object.values(s).reduce((a, b) => a + b, 0),
          to_confirm: (s.received ?? 0) + (s.pending_confirmation ?? 0),
          cancelled: s.cancelled ?? 0,
        });
      })
      .catch(() => undefined);
    listOrders({ limit: 1, statusIn: 'received,pending_confirmation', paymentMode: 'cod' })
      .then((p) => set({ risky_cod: p.total }))
      .catch(() => undefined);
    listOrderExceptions({ limit: 1 })
      .then((p) => set({ exceptions: p.total }))
      .catch(() => undefined);
    listNdrCases({ limit: 1 })
      .then((p) => {
        const t = p.facets?.tab ?? {};
        set({
          ndr:
            (t.open ?? 0) +
            (t.awaiting_customer ?? 0) +
            (t.customer_responded ?? 0) +
            (t.action_sent ?? 0) +
            (t.reattempt_scheduled ?? 0),
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pathname]);

  // ⌘K / Ctrl+K focuses the command search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const title = TITLES.find(([pattern]) => pattern.test(pathname))?.[1] ?? '';
  const crumbs = useMemo(() => {
    const list = ['Orders'];
    if (activeGroup && activeGroup.label !== title && activeGroup.key !== 'dashboard')
      list.push(activeGroup.label);
    if (title) list.push(title);
    return list;
  }, [activeGroup, title]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  function toggleCollapsed() {
    const next = collapsed ? 'full' : 'rail';
    setPref(next);
    try {
      localStorage.setItem(COLLAPSE_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this visit.
    }
  }

  const dockActive = pathname.startsWith('/orders/settings') ? 'settings' : 'orders';

  return (
    <div className={`app${collapsed ? ' rail' : ''}${drawer ? ' drawer-open' : ''}`}>
      <header className="app-top">
        <button
          type="button"
          className="icon-btn menu-only"
          aria-label="Open menu"
          onClick={() => setDrawer((d) => !d)}
        >
          <MenuIcon />
        </button>
        <Link to="/orders" className="logo-mark" aria-label="Home">
          <span />
        </Link>
        <div className="brand-chip">
          <BrandSwitcher />
        </div>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={`${c}-${i}`} className={i === crumbs.length - 1 ? 'current' : undefined}>
              {i > 0 && <ChevronRight size={14} />}
              {c}
            </span>
          ))}
        </nav>
        <form
          className="top-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const q = searchRef.current?.value.trim() ?? '';
            navigate(q ? `/orders/all?q=${encodeURIComponent(q)}` : '/orders/all');
            searchRef.current?.blur();
          }}
        >
          <SearchIcon size={18} />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search orders"
            placeholder="Search order, AWB, customer or phone…"
          />
          <kbd>⌘K</kbd>
        </form>
        <Link
          className="icon-btn"
          to="/system-health"
          aria-label="Help and system health"
          title="Help and system health"
        >
          <HelpIcon />
        </Link>
        <Link
          className="icon-btn"
          to="/orders/tracking/notifications"
          aria-label="Notifications"
          title="Customer notifications"
        >
          <BellIcon />
          {(counts.exceptions ?? 0) > 0 && <i className="dot" aria-hidden="true" />}
        </Link>
        <Link className="new-btn" to="/orders/new">
          <PlusIcon size={18} />
          <span>New</span>
        </Link>
      </header>

      <div className="app-body">
        <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
        <aside className="side" aria-label="Order management navigation">
          <div className="side-head">
            <span className="side-mod">
              <span className="side-mod-icon">
                <CartIcon size={18} />
              </span>
              <span className="side-label">Orders</span>
            </span>
            <button
              type="button"
              className="icon-btn sm collapse-btn"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={toggleCollapsed}
            >
              {collapsed ? <ChevronRight /> : <ChevronLeft />}
            </button>
          </div>
          <nav className="side-nav">
            {NAV.map((g) => {
              const Icon = g.icon;
              const isActive = activeGroup?.key === g.key;
              const badge = g.badgeKey ? counts[g.badgeKey] : undefined;
              if (g.to) {
                return (
                  <Link
                    key={g.key}
                    to={g.to}
                    title={g.label}
                    className={`side-item${isActive ? ' active' : ''}`}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <Icon size={18} />
                    <span className="side-label">{g.label}</span>
                  </Link>
                );
              }
              const expanded = open.has(g.key) && !collapsed;
              return (
                <div key={g.key} className={`side-group${isActive ? ' has-active' : ''}`}>
                  <button
                    type="button"
                    title={g.label}
                    className={`side-item${isActive && !expanded ? ' active' : ''}`}
                    aria-expanded={expanded}
                    onClick={() => {
                      if (collapsed) {
                        navigate(g.items![0].to);
                        return;
                      }
                      setOpen((prev) => {
                        const next = new Set(prev);
                        if (next.has(g.key)) next.delete(g.key);
                        else next.add(g.key);
                        return next;
                      });
                    }}
                  >
                    <Icon size={18} />
                    <span className="side-label">{g.label}</span>
                    {badge ? <span className="side-badge">{fmt(badge)}</span> : null}
                    <span className={`side-chev${expanded ? ' open' : ''}`}>
                      <ChevronRight size={16} />
                    </span>
                  </button>
                  {/* Always rendered so it can animate open and closed; hidden links leave the tab order. */}
                  <div
                    className={`side-sub-wrap${expanded ? ' open' : ''}`}
                    aria-hidden={!expanded}
                  >
                    <div className="side-sub">
                      {g.items!.map((leaf) => {
                        const active = leaf.to === target;
                        const n = leaf.countKey ? counts[leaf.countKey] : undefined;
                        return (
                          <Link
                            key={leaf.to}
                            to={leaf.to}
                            tabIndex={expanded ? undefined : -1}
                            className={`side-leaf${active ? ' active' : ''}`}
                            aria-current={active ? 'page' : undefined}
                          >
                            <span>{leaf.label}</span>
                            {n !== undefined && n > 0 && (
                              <span className={`side-count${leaf.tone ? ` ${leaf.tone}` : ''}`}>
                                {fmt(n)}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </nav>
        </aside>
        <main className="page">
          {/* Keyed by path: each page enters with the same short motion; tab changes do not. */}
          <div className="page-inner" key={pathname}>
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="dock" aria-label="Modules">
        {DOCK.map((d) => {
          const Icon = d.icon;
          const content = (
            <>
              <Icon size={20} />
              <span>{d.label}</span>
            </>
          );
          return d.to ? (
            <Link
              key={d.key}
              to={d.to}
              className={`dock-item${dockActive === d.key ? ' active' : ''}`}
              aria-current={dockActive === d.key ? 'page' : undefined}
            >
              {content}
            </Link>
          ) : (
            <button
              key={d.key}
              type="button"
              className="dock-item"
              disabled
              title={`${d.label} module is not built yet (Order Management is Step 1)`}
            >
              {content}
            </button>
          );
        })}
        <span className="dock-sep" aria-hidden="true" />
        <button type="button" className="dock-item" onClick={() => searchRef.current?.focus()}>
          <SearchIcon size={20} />
          <span>Search</span>
        </button>
        <span className="dock-avatar" title="Signed-in user (login arrives with B-14)">
          OS
        </span>
      </nav>
    </div>
  );
}
