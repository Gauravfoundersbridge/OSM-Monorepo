import { Route, Routes } from 'react-router-dom';
import { ModuleScreen } from '../oms/ModuleScreen';
import { SCREENS } from '../oms/screens';
import { CreateOrderPage } from './CreateOrderPage';
import { DashboardPage } from './DashboardPage';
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
      {SCREENS.map((screen) => (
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
