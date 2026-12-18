import { Navigate, Route, Routes } from 'react-router-dom';
import { AccountingSection } from './accounting/AccountingSection';
import { FloorApp } from './floor/FloorApp';
import { AppShell } from './layout/AppShell';
import { platformModules } from './modules';
import { OrdersSection } from './orders/OrdersSection';
import { AdminPage } from './pages/AdminPage';
import { HealthPage } from './pages/HealthPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { ModulePage } from './pages/ModulePage';
import { PlatformShell } from './shell/PlatformShell';
import { PublicTrackingPage } from './shipments/PublicTrackingPage';
import { WarehouseSectionRoutes } from './warehouse/WarehouseSection';

/** Modules that bring their own screens; the rest show the placeholder page. */
const BUILT = new Set(['/orders', '/warehouse', '/accounting']);

/** Every module under one address: Home lists the modules, each opens in its own shell. */
export function App(): JSX.Element {
  return (
    <Routes>
      {/* Handheld floor app (P6): full screen, outside the platform shell. */}
      <Route path="/floor/*" element={<FloorApp />} />

      {/* Public customer tracking page: no shell, no login (§6.5). */}
      <Route path="/track/:slug" element={<PublicTrackingPage />} />
      <Route path="/track/:slug/:ref" element={<PublicTrackingPage />} />

      {/* Order Management: ClickPost-style shell with its own sidebar. */}
      <Route element={<AppShell />}>
        <Route path="/orders/*" element={<OrdersSection />} />
        <Route path="/system-health" element={<HealthPage />} />
      </Route>

      {/* Platform shell: Home, Warehouse, Accounting and the modules still being built. */}
      <Route element={<PlatformShell />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/warehouse/*" element={<WarehouseSectionRoutes />} />
        <Route path="/accounting/*" element={<AccountingSection />} />
        {platformModules
          .filter((module) => !BUILT.has(module.path))
          .map((module) => (
            <Route
              key={module.path}
              path={`${module.path}/*`}
              element={<ModulePage module={module} />}
            />
          ))}
        <Route path="/admin" element={<AdminPage />} />
      </Route>
      <Route path="/health" element={<Navigate to="/system-health" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
