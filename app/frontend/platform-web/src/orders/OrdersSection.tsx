import { Route, Routes } from 'react-router-dom';
import { CreateOrderPage } from './CreateOrderPage';
import { DashboardPage } from './DashboardPage';
import { ImportOrdersPage } from './ImportOrdersPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersListPage } from './OrdersListPage';

/** Routes under /orders. */
export function OrdersSection(): JSX.Element {
  return (
    <Routes>
      <Route index element={<DashboardPage />} />
      <Route path="all" element={<OrdersListPage />} />
      <Route path="new" element={<CreateOrderPage />} />
      <Route path="import" element={<ImportOrdersPage />} />
      <Route path=":id" element={<OrderDetailPage />} />
    </Routes>
  );
}
