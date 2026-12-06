import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { errorMessages, getOrderStats, listOrders } from './api';
import { DailyOrdersChart, HorizontalBars } from './charts';
import { formatInr } from './totals';
import { Order, OrderStats, OrderStatus, STATUS_LABELS } from './types';

const PIPELINE: OrderStatus[] = [
  'new',
  'on_hold',
  'ready_to_ship',
  'courier_assigned',
  'pickup_scheduled',
  'shipped',
  'delivered',
  'rto',
  'cancelled',
];

export function DashboardPage(): JSX.Element {
  const [stats, setStats] = useState<OrderStats | null>(null);
  const [recent, setRecent] = useState<Order[]>([]);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([getOrderStats(), listOrders({ pageSize: 6 })])
      .then(([s, page]) => {
        if (!active) return;
        setStats(s);
        setRecent(page.items);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, []);

  const cod = stats?.byPaymentMode.cod ?? 0;
  const prepaid = stats?.byPaymentMode.prepaid ?? 0;
  const paymentTotal = cod + prepaid;
  const last14 = stats?.daily.reduce((sum, d) => sum + d.orders, 0) ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Orders dashboard</h1>
          <p>Live figures from order-management-service.</p>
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

      <section className="kpis" aria-label="Key figures">
        <Kpi label="Total orders" value={stats ? String(stats.totalOrders) : '—'} hint="All time" />
        <Kpi
          label="Orders today"
          value={stats ? String(stats.ordersToday) : '—'}
          hint="India time"
        />
        <Kpi
          label="Booked value"
          value={stats ? formatInr(stats.bookedValue) : '—'}
          hint="Excludes cancelled"
        />
        <Kpi
          label="Average order value"
          value={stats ? formatInr(stats.averageOrderValue) : '—'}
          hint="Excludes cancelled"
        />
        <Kpi
          label="COD to collect"
          value={stats ? formatInr(stats.codPendingValue) : '—'}
          hint="Open COD orders"
        />
      </section>

      <div className="cols">
        <section className="card">
          <div className="card-head">
            <h2>Orders per day</h2>
            <span className="card-sub">Last 14 days · {last14} orders</span>
          </div>
          {stats ? <DailyOrdersChart data={stats.daily} /> : <p className="faint">Loading…</p>}
        </section>
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <h2>Payment mix</h2>
              <span className="card-sub">{paymentTotal} orders</span>
            </div>
            <div className="split" aria-hidden="true">
              {paymentTotal === 0 ? (
                <span style={{ flex: 1, background: 'var(--neutral-bg)' }} />
              ) : (
                <>
                  {prepaid > 0 && <span style={{ flex: prepaid, background: 'var(--series-1)' }} />}
                  {cod > 0 && <span style={{ flex: cod, background: 'var(--series-2)' }} />}
                </>
              )}
            </div>
            <div className="legend">
              <div>
                <span>
                  <span className="swatch" style={{ background: 'var(--series-1)' }} />
                  Prepaid
                </span>
                <strong>{prepaid}</strong>
              </div>
              <div>
                <span>
                  <span className="swatch" style={{ background: 'var(--series-2)' }} />
                  Cash on delivery
                </span>
                <strong>{cod}</strong>
              </div>
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Order status</h2>
            </div>
            {stats && stats.totalOrders > 0 ? (
              <HorizontalBars
                items={PIPELINE.filter((s) => (stats.byStatus[s] ?? 0) > 0).map((s) => ({
                  key: s,
                  label: STATUS_LABELS[s],
                  value: stats.byStatus[s] ?? 0,
                }))}
              />
            ) : (
              <p className="faint">No orders yet.</p>
            )}
          </section>
        </div>
      </div>

      <section className="card row-gap">
        <div className="card-head">
          <h2>Recent orders</h2>
          <Link to="/orders/all">View all</Link>
        </div>
        {stats && recent.length === 0 ? (
          <div className="empty">
            <strong>No orders yet</strong>
            Create an order or import a CSV to get started.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Placed</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link className="mono" to={`/orders/${order.id}`}>
                        {order.orderNumber}
                      </Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td className="muted">
                      {new Date(order.orderedAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                      })}
                    </td>
                    <td>{order.paymentMode === 'cod' ? 'COD' : 'Prepaid'}</td>
                    <td>
                      <StatusBadge status={order.status} />
                    </td>
                    <td className="num">{formatInr(order.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-hint">{hint}</div>
    </div>
  );
}
