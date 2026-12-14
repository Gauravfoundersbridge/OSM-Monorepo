import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, WarehouseIcon } from '../../shell/icons';
import { devUser, setDevUser } from '../api/client';
import { useMeQuery } from '../api/warehouseApi';
import { PermissionContext, ToastProvider } from '../components';
import { LocationContext, storeLocation, storedLocation } from '../location';
import { DevUserSwitcher } from './DevUserSwitcher';
import { LocationSwitcher } from './LocationSwitcher';
import { WAREHOUSE_NAV, activeTarget, groupOf } from './nav';

const RAIL_KEY = 'wms.sidebar';
const readRail = (): string | null => {
  try {
    return localStorage.getItem(RAIL_KEY);
  } catch {
    return null;
  }
};
/** Below this width the full sidebar costs wide tables their last columns. */
const NARROW_QUERY = '(max-width: 1359px)';
const matchNarrow = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_QUERY).matches
    : false;

/**
 * App shell for /warehouse (client design, 14 Dec): card sidebar with collapsible sections,
 * a context bar (warehouse + acting user), and the routed page in a full-height work area.
 */
export function WarehouseLayout(): JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [pref, setPref] = useState<string | null>(readRail);
  const [narrow, setNarrow] = useState(matchNarrow);
  const collapsed = pref ? pref === 'rail' : narrow;
  const [user, setUser] = useState(devUser);
  const me = useMeQuery(user);
  const [locationId, setLocation] = useState(storedLocation);
  const setLocationId = useCallback((id: string) => {
    storeLocation(id);
    setLocation(id);
  }, []);
  const location = useMemo(() => ({ locationId, setLocationId }), [locationId, setLocationId]);
  const target = activeTarget(pathname);
  const activeGroup = groupOf(target);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(activeGroup ? [activeGroup.key] : ['inventory']),
  );

  useEffect(() => {
    if (activeGroup?.items)
      setOpen((prev) => (prev.has(activeGroup.key) ? prev : new Set(prev).add(activeGroup.key)));
  }, [activeGroup]);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = (): void => setNarrow(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const switchUser = (code: string): void => {
    setDevUser(code);
    setUser(code);
  };
  const toggleRail = (): void => {
    const next = collapsed ? 'full' : 'rail';
    setPref(next);
    try {
      localStorage.setItem(RAIL_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this visit.
    }
  };

  return (
    <ToastProvider>
      <PermissionContext.Provider value={me.data?.permissions ?? []}>
        <LocationContext.Provider value={location}>
          <div className={`wms${collapsed ? ' collapsed' : ''}`}>
            <aside className="side" aria-label="Warehouse navigation">
              <div className="side-head">
                <span className="side-mod">
                  <span className="side-mod-icon">
                    <WarehouseIcon size={18} />
                  </span>
                  <span className="side-label">Warehouse</span>
                </span>
                <button
                  type="button"
                  className="icon-btn sm collapse-btn"
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  onClick={toggleRail}
                >
                  {collapsed ? <ChevronRight /> : <ChevronLeft />}
                </button>
              </div>
              <nav className="side-nav">
                {WAREHOUSE_NAV.map((g) => {
                  const Icon = g.icon;
                  const isActive = activeGroup?.key === g.key;
                  if (g.to) {
                    return (
                      <Link
                        key={g.key}
                        to={g.to}
                        title={g.phase ? `${g.label} · planned ${g.phase}` : g.label}
                        className={`side-item${isActive ? ' active' : ''}${g.phase ? ' planned' : ''}`}
                        aria-current={isActive ? 'page' : undefined}
                      >
                        <Icon size={18} />
                        <span className="side-label">{g.label}</span>
                        {g.phase && <span className="side-phase">{g.phase}</span>}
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
                        <span className={`side-chev${expanded ? ' open' : ''}`}>
                          <ChevronRight size={16} />
                        </span>
                      </button>
                      <div
                        className={`side-sub-wrap${expanded ? ' open' : ''}`}
                        aria-hidden={!expanded}
                      >
                        <div className="side-sub">
                          {g.items!.map((leaf) => {
                            const active = leaf.to === target;
                            return (
                              <Link
                                key={leaf.to}
                                to={leaf.to}
                                tabIndex={expanded ? undefined : -1}
                                className={`side-leaf${active ? ' active' : ''}`}
                                aria-current={active ? 'page' : undefined}
                              >
                                {leaf.label}
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <Link
                  to="/warehouse/kit"
                  title="UI kit"
                  className={`side-item dev${target === undefined && pathname.endsWith('/kit') ? ' active' : ''}`}
                >
                  <span className="side-dev-dot" aria-hidden="true" />
                  <span className="side-label">UI kit</span>
                  <span className="side-phase">dev</span>
                </Link>
              </nav>
            </aside>
            <div className="wms-main">
              <header className="wms-header">
                <LocationSwitcher
                  locationIds={me.data?.locationIds}
                  value={locationId}
                  onChange={setLocationId}
                />
                <span className="spacer" />
                <DevUserSwitcher value={user} onChange={switchUser} />
                <span className="wms-env">Local dev · auth off</span>
              </header>
              <main className="wms-content">
                <div className="page-inner" key={pathname}>
                  {me.error && (
                    <div
                      className="wms-card"
                      role="alert"
                      style={{ borderColor: 'var(--wms-red)' }}
                    >
                      <strong>Can&apos;t identify the acting user:</strong> {me.error.message}
                    </div>
                  )}
                  <Outlet />
                </div>
              </main>
            </div>
          </div>
        </LocationContext.Provider>
      </PermissionContext.Provider>
    </ToastProvider>
  );
}
