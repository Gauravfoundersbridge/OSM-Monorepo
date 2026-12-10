import { Route, Routes } from 'react-router-dom';
import { ModuleScreen } from '../oms/ModuleScreen';
import { SCREENS } from '../oms/screens';
import { CreateOrderPage } from './CreateOrderPage';
import { CustomersPage } from './CustomersPage';
import { DashboardPage } from './DashboardPage';
import { ExceptionsPage } from './ExceptionsPage';
import { ImportOrdersPage } from './ImportOrdersPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersListPage } from './OrdersListPage';

/** Routes under /orders. Static module paths rank above the order-id route. */
export function OrdersSection(): JSX.Element {
  return (
    <Routes>
      <Route index element={<DashboardPage />} />
      <Route path="all" element={<OrdersListPage />} />
      <Route path="new" element={<CreateOrderPage />} />
      <Route path="import" element={<ImportOrdersPage />} />
      <Route path="exceptions" element={<ExceptionsPage />} />
      {/* Customers has its live screen (GET /v1/customers); the config screen stays for the layout. */}
      <Route path="customers" element={<CustomersPage />} />
      {SCREENS.filter((screen) => screen.path !== 'customers').map((screen) => (
        <Route
          key={screen.path}
          path={screen.path}
          element={<ModuleScreen key={screen.path} screen={screen} />}
        />
      ))}
      <Route path=":id" element={<OrderDetailPage />} />
    </Routes>
  );
}
