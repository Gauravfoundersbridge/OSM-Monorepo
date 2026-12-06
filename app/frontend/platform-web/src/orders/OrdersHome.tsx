import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages, listOrders } from './api';
import { formatInr } from './totals';
import { Order, STATUS_LABELS } from './types';

/**
 * Minimal recent-orders view so created orders can be opened. The full orders list
 * (filters, columns, search) is N-P5 and will replace this table.
 */
export function OrdersHome(): JSX.Element {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    listOrders({ pageSize: 20 })
      .then((page) => active && setOrders(page.items))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="orders">
      <div className="toolbar">
        <h1>Orders</h1>
        <Link className="button primary" to="/orders/new">
          Create order
        </Link>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="card">
        <h2>Recent orders</h2>
        {orders === null && errors.length === 0 && <p className="muted">Loading…</p>}
        {orders?.length === 0 && <p className="muted">No orders yet.</p>}
        {orders && orders.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link to={`/orders/${order.id}`}>{order.orderNumber}</Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td>{order.paymentMode.toUpperCase()}</td>
                    <td>
                      <span className={`badge ${order.status}`}>{STATUS_LABELS[order.status]}</span>
                    </td>
                    <td className="num">{formatInr(order.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  );
}

export function ErrorList({ errors }: { errors: string[] }): JSX.Element {
  return (
    <div className="errors" role="alert">
      <ul>
        {errors.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </div>
  );
}
