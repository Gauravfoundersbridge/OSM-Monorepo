import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { MODULE_UI, platformModules } from '../modules';
import { warehouseCrumbs } from '../warehouse/layout/nav';
import {
  BellIcon,
  BookIcon,
  CartIcon,
  ChevronRight,
  HelpIcon,
  HomeIcon,
  PlusIcon,
  ScaleIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  WarehouseIcon,
} from './icons';

type Icon = (p: { size?: number }) => JSX.Element;

/** Module dock (client design): one place to jump between modules; the names stay accessible. */
const DOCK: { to: string; label: string; name: string; icon: Icon; end?: boolean }[] = [
  { to: '/', label: 'Home', name: 'Home', icon: HomeIcon, end: true },
  { to: '/orders', label: 'Orders', name: 'Orders', icon: CartIcon },
  { to: '/warehouse', label: 'Warehouse', name: 'Warehouse', icon: WarehouseIcon },
  { to: '/accounting', label: 'Books', name: 'Accounting (Books)', icon: BookIcon },
  { to: '/reconciliation', label: 'Recon', name: 'Reconciliation', icon: ScaleIcon },
  { to: '/analytics', label: 'AI', name: 'Analytics & AI', icon: SparkIcon },
  { to: '/admin', label: 'Settings', name: 'Admin settings', icon: SettingsIcon },
];

/** Everything a person can create, grouped by module; every entry opens a working form. */
const CREATE: { group: string; items: { to: string; label: string; hint: string }[] }[] = [
  {
    group: 'Warehouse',
    items: [
      {
        to: '/warehouse/catalogue/skus/new',
        label: 'Product (SKU)',
        hint: 'Category, price, tracking, barcodes',
      },
      {
        to: '/warehouse/inbound/expected?new=1',
        label: 'Expected receipt',
        hint: 'PO, ASN, transfer or return due in',
      },
      {
        to: '/warehouse/inbound/grns?blind=1',
        label: 'Blind GRN',
        hint: 'Goods arrived with no PO or ASN',
      },
      {
        to: '/warehouse/inventory/adjustments/new',
        label: 'Stock adjustment',
        hint: 'Count, correction, found, damage, scrap',
      },
      { to: '/warehouse/setup/locations/new', label: 'Warehouse', hint: 'A new site or store' },
      {
        to: '/warehouse/setup/bins/bulk-create',
        label: 'Bins (bulk)',
        hint: 'Zone → aisle → rack → shelf pattern',
      },
    ],
  },
  {
    group: 'Orders',
    items: [{ to: '/orders/new', label: 'Order', hint: 'Manual order with live totals' }],
  },
];

function crumbsFor(pathname: string): string[] {
  if (pathname === '/') return ['Home'];
  const module = platformModules.find((m) => pathname.startsWith(m.path));
  if (module) {
    const short = MODULE_UI[module.path]?.short ?? module.title;
    return module.path === '/warehouse' ? [short, ...warehouseCrumbs(pathname)] : [short];
  }
  if (pathname.startsWith('/admin')) return ['Admin'];
  if (pathname.startsWith('/health')) return ['Service health'];
  if (pathname.startsWith('/login')) return ['Sign in'];
  return [];
}

/**
 * One shell for the whole platform (client design, 14 Dec): a light top bar (module chip,
 * breadcrumbs, search, help, notifications, + New) and a floating module dock.
 */
export function PlatformShell(): JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const crumbs = crumbsFor(pathname);
  const inWarehouse = pathname.startsWith('/warehouse');
  const module = platformModules.find((m) => pathname.startsWith(m.path));

  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') setMenu(false);
    };
    const onClick = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, []);

  return (
    <div className="cos-app">
      <header className="cos-topbar">
        <Link to="/" className="cos-logo" aria-label="Commerce OS home">
          <span className="mark" aria-hidden="true" />
        </Link>
        {module && (
          <Link to={module.path} className="cos-chip">
            {MODULE_UI[module.path]?.short ?? module.title}
          </Link>
        )}
        <nav className="cos-crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={`${c}-${i}`} className={i === crumbs.length - 1 ? 'current' : undefined}>
              {i > 0 && <ChevronRight size={14} />}
              {c}
            </span>
          ))}
        </nav>
        <form
          className="cos-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const q = searchRef.current?.value.trim() ?? '';
            if (!q) return;
            navigate(
              inWarehouse
                ? `/warehouse/inventory/lookup?code=${encodeURIComponent(q)}`
                : `/orders?q=${encodeURIComponent(q)}`,
            );
            searchRef.current?.blur();
          }}
        >
          <SearchIcon size={18} />
          <input
            ref={searchRef}
            type="search"
            aria-label={inWarehouse ? 'Look up a code' : 'Search'}
            placeholder={
              inWarehouse ? 'Scan or type a barcode, SKU, bin or batch…' : 'Search orders…'
            }
          />
          <kbd>⌘K</kbd>
        </form>
        <NavLink
          to="/health"
          className="cos-icon"
          aria-label="Service health"
          title="Service health"
        >
          <HelpIcon />
        </NavLink>
        <NavLink
          to={inWarehouse ? '/warehouse/dashboard' : '/'}
          className="cos-icon"
          aria-label="Alerts"
          title="Alerts on the dashboard"
        >
          <BellIcon />
        </NavLink>
        <div className="cos-new-wrap" ref={menuRef}>
          <button
            type="button"
            className="cos-new"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <PlusIcon size={18} />
            <span>New</span>
          </button>
          {menu && (
            <div className="cos-menu" role="menu" aria-label="Create">
              {CREATE.map((g) => (
                <div key={g.group} className="cos-menu-group">
                  <div className="cos-menu-title">{g.group}</div>
                  {g.items.map((item) => (
                    <Link key={item.to} to={item.to} role="menuitem" className="cos-menu-item">
                      <span className="plus" aria-hidden="true">
                        <PlusIcon size={14} />
                      </span>
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.hint}</small>
                      </span>
                    </Link>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </header>

      <Outlet />

      <nav className="cos-dock" aria-label="Modules">
        {DOCK.map((d) => {
          const IconEl = d.icon;
          const live = d.to === '/' || d.to === '/admin' || MODULE_UI[d.to]?.status !== 'planned';
          return (
            <NavLink
              key={d.to}
              to={d.to}
              end={d.end}
              aria-label={d.name}
              title={live ? d.name : `${d.name} · planned`}
              className={({ isActive }) =>
                `cos-dock-item${isActive ? ' active' : ''}${live ? '' : ' soon'}`
              }
            >
              <IconEl size={20} />
              <span>{d.label}</span>
            </NavLink>
          );
        })}
        <span className="cos-dock-sep" aria-hidden="true" />
        <button type="button" className="cos-dock-item" onClick={() => searchRef.current?.focus()}>
          <SearchIcon size={20} />
          <span>Search</span>
        </button>
        <NavLink to="/login" className="cos-avatar" aria-label="Account" title="Account · auth off">
          OS
        </NavLink>
      </nav>
    </div>
  );
}
