import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { SCREENS } from '../oms/screens';
import { BrandSwitcher } from './BrandSwitcher';
import {
  AlertIcon,
  ChartIcon,
  DashboardIcon,
  GearIcon,
  ListIcon,
  MenuIcon,
  PlugIcon,
  PlusIcon,
  PulseIcon,
  ReturnIcon,
  RouteIcon,
  RupeeIcon,
  TruckIcon,
  UploadIcon,
  UsersIcon,
} from './icons';

type NavItem = { to: string; label: string; icon: () => JSX.Element; end: boolean };

/** Full OMS module map (Build Spec 1 §3). Screens fill with data phase by phase. */
const NAV: { label: string; items: NavItem[] }[] = [
  {
    label: 'Orders',
    items: [
      { to: '/orders', label: 'Dashboard', icon: DashboardIcon, end: true },
      { to: '/orders/all', label: 'All orders', icon: ListIcon, end: false },
      { to: '/orders/new', label: 'Create order', icon: PlusIcon, end: true },
      { to: '/orders/import', label: 'Bulk import', icon: UploadIcon, end: true },
      { to: '/orders/exceptions', label: 'Exceptions', icon: AlertIcon, end: true },
      { to: '/orders/sla', label: 'SLA breaches', icon: AlertIcon, end: true },
    ],
  },
  {
    label: 'Shipping',
    items: [
      { to: '/orders/shipments', label: 'Shipments', icon: TruckIcon, end: true },
      { to: '/orders/shipments/manifests', label: 'Manifests', icon: ListIcon, end: true },
      { to: '/orders/shipments/pickups', label: 'Pickups', icon: TruckIcon, end: true },
      { to: '/orders/tracking', label: 'Tracking', icon: RouteIcon, end: true },
      { to: '/orders/tracking/notifications', label: 'Notifications', icon: PulseIcon, end: true },
      { to: '/orders/tracking/settings', label: 'Tracking page', icon: GearIcon, end: true },
    ],
  },
  {
    label: 'After delivery',
    items: [
      { to: '/orders/ndr', label: 'NDR', icon: AlertIcon, end: true },
      { to: '/orders/returns', label: 'Returns', icon: ReturnIcon, end: true },
      { to: '/orders/returns/rto', label: 'RTO', icon: ReturnIcon, end: true },
      { to: '/orders/refunds', label: 'Refunds', icon: RupeeIcon, end: true },
      { to: '/orders/customers', label: 'Customers', icon: UsersIcon, end: true },
    ],
  },
  {
    label: 'Couriers',
    items: [
      { to: '/orders/couriers', label: 'Courier accounts', icon: TruckIcon, end: true },
      {
        to: '/orders/couriers/pickup-locations',
        label: 'Pickup locations',
        icon: RouteIcon,
        end: true,
      },
      { to: '/orders/couriers/rate-cards', label: 'Rate cards', icon: RupeeIcon, end: true },
      {
        to: '/orders/couriers/rate-calculator',
        label: 'Rate calculator',
        icon: RupeeIcon,
        end: true,
      },
      {
        to: '/orders/couriers/serviceability',
        label: 'Serviceability',
        icon: RouteIcon,
        end: true,
      },
      { to: '/orders/couriers/rules', label: 'Allocation rules', icon: RouteIcon, end: true },
      { to: '/orders/couriers/performance', label: 'Performance', icon: ChartIcon, end: true },
    ],
  },
  {
    label: 'Channels',
    items: [
      { to: '/orders/channels', label: 'Connections', icon: PlugIcon, end: true },
      { to: '/orders/channels/listings', label: 'Listings', icon: ListIcon, end: true },
      { to: '/orders/channels/inventory', label: 'Inventory sync', icon: RouteIcon, end: true },
    ],
  },
  {
    label: 'Admin',
    items: [
      { to: '/orders/reports', label: 'Reports', icon: ChartIcon, end: true },
      { to: '/orders/settings', label: 'Order settings', icon: GearIcon, end: true },
      {
        to: '/orders/settings/allocation',
        label: 'Allocation settings',
        icon: GearIcon,
        end: true,
      },
      { to: '/orders/settings/sla', label: 'SLA settings', icon: GearIcon, end: true },
      { to: '/orders/settings/ndr', label: 'NDR settings', icon: GearIcon, end: true },
      { to: '/orders/stock-stub', label: 'Stock (until WMS)', icon: ListIcon, end: true },
      { to: '/system-health', label: 'System health', icon: PulseIcon, end: true },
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
  [/^\/orders\/ndr\/[^/]+/, 'NDR record'],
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

export function AppShell(): JSX.Element {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const title = TITLES.find(([pattern]) => pattern.test(pathname))?.[1] ?? '';
  const section = pathname.startsWith('/system-health') ? 'Platform' : 'Order Management';

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark">OS</span>
          <span>
            OSM Platform
            <small>Commerce operations</small>
          </span>
        </div>
        {NAV.map((group) => (
          <nav key={group.label} className="nav-group" aria-label={group.label}>
            <div className="nav-label">{group.label}</div>
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                <Icon />
                {label}
              </NavLink>
            ))}
          </nav>
        ))}
        <div className="sidebar-foot">Step 1 · Order Management</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="actions">
            <button
              type="button"
              className="ghost menu-btn"
              aria-label="Open menu"
              onClick={() => setOpen((value) => !value)}
            >
              <MenuIcon />
            </button>
            <span className="crumbs">
              {section} / <strong>{title}</strong>
            </span>
          </div>
          <div className="actions">
            <BrandSwitcher />
            <span className="env-pill">
              <b>●</b> Development
            </span>
          </div>
        </header>
        <div className="content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
