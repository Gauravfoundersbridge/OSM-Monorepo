import { useCallback, useMemo, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { devUser, setDevUser } from '../api/client';
import { useMeQuery } from '../api/warehouseApi';
import { PermissionContext, ToastProvider } from '../components';
import { LocationContext, storeLocation, storedLocation } from '../location';
import { WAREHOUSE_SECTIONS } from '../sections';
import { DevUserSwitcher } from './DevUserSwitcher';
import { LocationSwitcher } from './LocationSwitcher';

/** App shell for /warehouse: sidebar, header with location + user, routed content. */
export function WarehouseLayout(): JSX.Element {
  const [collapsed, setCollapsed] = useState(false);
  const [user, setUser] = useState(devUser);
  const me = useMeQuery(user);
  const [locationId, setLocation] = useState(storedLocation);
  const setLocationId = useCallback((id: string) => {
    storeLocation(id);
    setLocation(id);
  }, []);
  const location = useMemo(() => ({ locationId, setLocationId }), [locationId, setLocationId]);

  const switchUser = (code: string): void => {
    setDevUser(code);
    setUser(code);
  };

  return (
    <ToastProvider>
      <PermissionContext.Provider value={me.data?.permissions ?? []}>
        <LocationContext.Provider value={location}>
          <div className={`wms${collapsed ? ' collapsed' : ''}`}>
            <aside className="wms-sidebar" aria-label="Warehouse navigation">
              <div className="wms-brand">
                <span>Warehouse</span>
                <button
                  type="button"
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  onClick={() => setCollapsed((c) => !c)}
                >
                  {collapsed ? '»' : '«'}
                </button>
              </div>
              <ul className="wms-nav">
                {WAREHOUSE_SECTIONS.map((section) => (
                  <li key={section.path}>
                    <NavLink to={`/warehouse/${section.path}`} title={section.label}>
                      <span className="icon" aria-hidden="true">
                        {section.icon}
                      </span>
                      <span className="label">{section.label}</span>
                      {!['P1', 'P2'].includes(section.phase) && (
                        <span className="phase">{section.phase}</span>
                      )}
                    </NavLink>
                  </li>
                ))}
                <li>
                  <NavLink to="/warehouse/kit" title="UI kit">
                    <span className="icon" aria-hidden="true">
                      ◇
                    </span>
                    <span className="label">UI kit</span>
                    <span className="phase">dev</span>
                  </NavLink>
                </li>
              </ul>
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
                {me.error && (
                  <div className="wms-card" role="alert" style={{ borderColor: 'var(--wms-red)' }}>
                    <strong>Can't identify the acting user:</strong> {me.error.message}
                  </div>
                )}
                <Outlet />
              </main>
            </div>
          </div>
        </LocationContext.Provider>
      </PermissionContext.Provider>
    </ToastProvider>
  );
}
