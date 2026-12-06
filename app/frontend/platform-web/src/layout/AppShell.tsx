import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { DashboardIcon, ListIcon, MenuIcon, PlusIcon, PulseIcon, UploadIcon } from './icons';

/** Only shipped features appear here; modules are added as they are built. */
const NAV = [
  {
    label: 'Order Management',
    items: [
      { to: '/orders', label: 'Dashboard', icon: DashboardIcon, end: true },
      { to: '/orders/all', label: 'All orders', icon: ListIcon, end: false },
      { to: '/orders/new', label: 'Create order', icon: PlusIcon, end: true },
      { to: '/orders/import', label: 'Import CSV', icon: UploadIcon, end: true },
    ],
  },
  {
    label: 'Platform',
    items: [{ to: '/system-health', label: 'System health', icon: PulseIcon, end: true }],
  },
];

const TITLES: [RegExp, string][] = [
  [/^\/orders\/?$/, 'Dashboard'],
  [/^\/orders\/all/, 'All orders'],
  [/^\/orders\/new/, 'Create order'],
  [/^\/orders\/import/, 'Import CSV'],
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
          <span className="env-pill">
            <b>●</b> Development
          </span>
        </header>
        <div className="content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
