import { Route, Routes } from 'react-router-dom';
import { CreateOrderPage } from './CreateOrderPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersHome } from './OrdersHome';
import './orders.css';

/** Routes under /orders. */
export function OrdersSection(): JSX.Element {
  return (
    <Routes>
      <Route index element={<OrdersHome />} />
      <Route path="new" element={<CreateOrderPage />} />
      <Route path=":id" element={<OrderDetailPage />} />
    </Routes>
  );
}
