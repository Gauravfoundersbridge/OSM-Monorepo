import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { OrdersSection } from './orders/OrdersSection';
import { HealthPage } from './pages/HealthPage';

/**
 * Only shipped features are routed. Other modules (warehouse, accounting, reconciliation,
 * analytics) and login are added here as they are built.
 */
export function App(): JSX.Element {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/orders" replace />} />
        <Route path="/orders/*" element={<OrdersSection />} />
        <Route path="/system-health" element={<HealthPage />} />
        <Route path="*" element={<Navigate to="/orders" replace />} />
      </Route>
    </Routes>
  );
}
