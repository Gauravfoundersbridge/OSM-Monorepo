import { Fragment } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { platformModules } from './modules';
import { AdminPage } from './pages/AdminPage';
import { HealthPage } from './pages/HealthPage';
import { LoginPage } from './pages/LoginPage';
import { ModulePage } from './pages/ModulePage';
import { OrdersSection } from './orders/OrdersSection';
import { WarehouseSectionRoutes } from './warehouse/WarehouseSection';

export function App(): JSX.Element {
  return (
    <>
      <nav>
        <Link to="/">Login</Link>
        {platformModules.map((module) => (
          <Fragment key={module.path}>
            {' · '}
            <Link to={module.path}>{module.title}</Link>
          </Fragment>
        ))}
        {' · '}
        <Link to="/admin">Admin</Link> · <Link to="/health">Health</Link>
      </nav>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/orders/*" element={<OrdersSection />} />
        <Route path="/warehouse/*" element={<WarehouseSectionRoutes />} />
        {platformModules
          .filter((module) => module.path !== '/orders' && module.path !== '/warehouse')
          .map((module) => (
            <Route
              key={module.path}
              path={`${module.path}/*`}
              element={<ModulePage module={module} />}
            />
          ))}
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/health" element={<HealthPage />} />
      </Routes>
    </>
  );
}
