import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { errorMessages, listOrders } from './api';
import { formatPaise } from './totals';
import { OrderPage, OrderStatus, PAYMENT_LABELS, PaymentMode, STATUS_LABELS } from './types';

const PAGE_SIZE = 20;

/** Filters live in the URL so a filtered view can be shared or refreshed. */
export function OrdersListPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const status = (params.get('status') ?? '') as OrderStatus | '';
  const paymentMode = (params.get('payment') ?? '') as PaymentMode | '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);

  const [draft, setDraft] = useState(search);
  const [data, setData] = useState<OrderPage | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => setDraft(search), [search]);

  useEffect(() => {
    let active = true;
    setErrors([]);
    listOrders({
      search: search || undefined,
      status: status || undefined,
      paymentMode: paymentMode || undefined,
      page,
      pageSize: PAGE_SIZE,
    })
      .then((result) => active && setData(result))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [search, status, paymentMode, page]);

  // Debounce typing into the search box.
  useEffect(() => {
    if (draft === search) return;
    const timer = setTimeout(() => update({ search: draft }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const from = data && data.total > 0 ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = data ? Math.min(page * PAGE_SIZE, data.total) : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>All orders</h1>
          <p>Search and filter every order in this organisation.</p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/import">
            Import CSV
          </Link>
          <Link className="button primary" to="/orders/new">
            Create order
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="filters">
          <input
            type="search"
            aria-label="Search orders"
            placeholder="Search order number, customer name or phone"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <select
            aria-label="Status"
            value={status}
            onChange={(e) => update({ status: e.target.value })}
          >
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABELS) as OrderStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="Payment mode"
            value={paymentMode}
            onChange={(e) => update({ payment: e.target.value })}
          >
            <option value="">All payments</option>
            <option value="prepaid">Prepaid</option>
            <option value="cod">Cash on delivery</option>
          </select>
          {(search || status || paymentMode) && (
            <button
              type="button"
              className="ghost"
              onClick={() => setParams({}, { replace: true })}
            >
              Clear filters
            </button>
          )}
        </div>
        {data && data.items.length === 0 ? (
          <div className="empty">
            <strong>No orders found</strong>
            {search || status || paymentMode
              ? 'Try a different search or clear the filters.'
              : 'Create an order or import a CSV to get started.'}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Channel</th>
                  <th>Customer</th>
                  <th>Phone</th>
                  <th>Destination</th>
                  <th>Placed</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link className="mono" to={`/orders/${order.id}`}>
                        {order.orderNo}
                      </Link>
                    </td>
                    <td className="muted">{order.channel.toUpperCase()}</td>
                    <td>{order.customerName}</td>
                    <td className="muted">{order.customerPhone}</td>
                    <td className="muted">
                      {order.shippingAddress.city} · {order.shippingAddress.pincode}
                    </td>
                    <td className="muted">
                      {new Date(order.orderDate).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                    <td>{PAYMENT_LABELS[order.paymentMode]}</td>
                    <td>
                      <StatusBadge status={order.status} />
                    </td>
                    <td className="num">{formatPaise(order.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > 0 && (
          <div className="pager">
            <span>
              Showing {from}–{to} of {data.total}
            </span>
            <div className="actions">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => update({ page: String(page - 1) })}
              >
                Previous
              </button>
              <span>
                Page {page} of {pages}
              </span>
              <button
                type="button"
                disabled={page >= pages}
                onClick={() => update({ page: String(page + 1) })}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
