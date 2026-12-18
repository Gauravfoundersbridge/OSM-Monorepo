import { Route, Routes } from 'react-router-dom';
import { FloorApp } from './floor/FloorApp';
import { platformModules } from './modules';
import { AdminPage } from './pages/AdminPage';
import { HealthPage } from './pages/HealthPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { ModulePage } from './pages/ModulePage';
import { OrdersSection } from './orders/OrdersSection';
import { PlatformShell } from './shell/PlatformShell';
import { WarehouseSectionRoutes } from './warehouse/WarehouseSection';

/** Every module under one address and one shell (top bar with the module switcher). */
export function App(): JSX.Element {
  return (
    <Routes>
      {/* Handheld floor app (P6): full screen, outside the platform shell. */}
      <Route path="/floor/*" element={<FloorApp />} />
      <Route element={<PlatformShell />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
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
      </Route>
    </Routes>
  );
}
