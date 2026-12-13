import { NavLink, Outlet } from 'react-router-dom';
import { MODULE_UI, platformModules } from '../modules';

/**
 * One shell for the whole platform: every module lives under the same address, reached from
 * the top bar (Home, Orders, Warehouse, Accounting, Reconciliation, Analytics, Admin).
 */
export function PlatformShell(): JSX.Element {
  return (
    <>
      <header className="cos-topbar">
        <NavLink to="/" className="cos-logo" end>
          <span className="mark" aria-hidden="true">
            ◆
          </span>
          <span>
            Commerce OS <small>operations</small>
          </span>
        </NavLink>
        <nav className="cos-modules" aria-label="Modules">
          <NavLink to="/" end>
            Home
          </NavLink>
          {platformModules.map((module) => (
            <NavLink key={module.path} to={module.path}>
              <span
                className={`dot${MODULE_UI[module.path]?.status === 'live' ? '' : ' soon'}`}
                aria-hidden="true"
              />
              {MODULE_UI[module.path]?.short ?? module.title}
            </NavLink>
          ))}
          <NavLink to="/admin">Admin</NavLink>
        </nav>
        <span className="spacer" />
        <NavLink to="/health" className="cos-env" title="Service health">
          Local · auth off
        </NavLink>
        <NavLink to="/login" className="cos-avatar" aria-label="Account">
          ☺
        </NavLink>
      </header>
      <Outlet />
    </>
  );
}
