import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { OrdersSection } from './orders/OrdersSection';
import { HealthPage } from './pages/HealthPage';
import { WarehouseSectionRoutes } from './warehouse/WarehouseSection';
import { PublicTrackingPage } from './shipments/PublicTrackingPage';

/**
 * Only shipped features are routed. Other modules (warehouse, accounting, reconciliation,
 * analytics) and login are added here as they are built.
 */
export function App(): JSX.Element {
  return (
    <Routes>
      {/* Public customer tracking page: no shell, no login (§6.5). */}
      <Route path="/track/:slug" element={<PublicTrackingPage />} />
      <Route path="/track/:slug/:ref" element={<PublicTrackingPage />} />
      <Route path="/warehouse/*" element={<WarehouseSectionRoutes />} />
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/orders" replace />} />
        <Route path="/orders/*" element={<OrdersSection />} />
        <Route path="/system-health" element={<HealthPage />} />
        <Route path="*" element={<Navigate to="/orders" replace />} />
      </Route>
    </Routes>
  );
}
