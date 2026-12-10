import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { ListIcon, PlusIcon, UploadIcon } from '../layout/icons';
import { errorMessages, getOrderStats, listOrders } from './api';
import { DailyMetric, DailyOrdersChart, HorizontalBars } from './charts';
import { formatInr, formatPaise } from './totals';
import { Order, OrderStats, OrderStatus, STATUS_LABELS } from './types';

/** Spec order lifecycle (§4), in pipeline order. */
const PIPELINE: OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
  'shipped',
  'delivered',
  'rto',
  'returned',
  'completed',
  'cancelled',
];

/** Last 7 days vs the 7 before, from the 14-day series. */
function weekOverWeek(stats: OrderStats, pick: (d: OrderStats['daily'][number]) => number) {
  const values = stats.daily.map(pick);
  const current = values.slice(-7).reduce((a, b) => a + b, 0);
  const previous = values.slice(-14, -7).reduce((a, b) => a + b, 0);
  const change = previous === 0 ? null : ((current - previous) / previous) * 100;
  return { current, previous, change };
}

const today = new Date().toLocaleDateString('en-IN', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function DashboardPage(): JSX.Element {
  const [stats, setStats] = useState<OrderStats | null>(null);
  const [recent, setRecent] = useState<Order[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [metric, setMetric] = useState<DailyMetric>('orders');

  useEffect(() => {
    let active = true;
    Promise.all([getOrderStats(), listOrders({ pageSize: 8 })])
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
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const ordersWow = stats ? weekOverWeek(stats, (d) => d.orders) : null;
  const valueWow = stats ? weekOverWeek(stats, (d) => d.valuePaise) : null;
  const periodTotal =
    stats?.daily.reduce(
      (sum, d) => sum + (metric === 'orders' ? d.orders : d.valuePaise / 100),
      0,
    ) ?? 0;
  const cancelled = stats?.byStatus.cancelled ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">{today}</span>
          <h1>Orders overview</h1>
          <p>Live from order-management-service · India time</p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/import">
            <UploadIcon /> Import CSV
          </Link>
          <Link className="button primary" to="/orders/new">
            <PlusIcon /> Create order
          </Link>
        </div>
      </div>

      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="kpis" aria-label="Key figures">
        <Kpi
          label="Total orders"
          value={stats ? stats.totalOrders.toLocaleString('en-IN') : '—'}
          tone="blue"
          icon={<ListIcon />}
          foot={ordersWow && <Delta change={ordersWow.change} suffix="orders, last 7 days" />}
        />
        <Kpi
          label="Booked value"
          value={stats ? formatPaise(stats.bookedPaise) : '—'}
          tone="green"
          icon={<RupeeIcon />}
          foot={valueWow && <Delta change={valueWow.change} suffix="value, last 7 days" />}
        />
        <Kpi
          label="Average order value"
          value={stats ? formatPaise(stats.averageOrderPaise) : '—'}
          tone="violet"
          icon={<CartIcon />}
          foot={<span className="faint">Excludes cancelled orders</span>}
        />
        <Kpi
          label="COD to collect"
          value={stats ? formatPaise(stats.codPendingPaise) : '—'}
          tone="orange"
          icon={<WalletIcon />}
          foot={<span className="faint">{cod} COD orders open</span>}
        />
        <Kpi
          label="Orders today"
          value={stats ? String(stats.ordersToday) : '—'}
          tone="aqua"
          icon={<CalendarIcon />}
          foot={
            <span className="faint">
              {cancelled} cancelled ({pct(cancelled, stats?.totalOrders ?? 0)}% of all)
            </span>
          }
        />
      </section>

      <div className="dash-grid">
        <section className="card span-2">
          <div className="card-head">
            <div>
              <h2>{metric === 'orders' ? 'Orders per day' : 'Booked value per day'}</h2>
              <span className="card-sub">
                Last 14 days ·{' '}
                {metric === 'orders' ? `${periodTotal} orders` : formatInr(periodTotal)}
              </span>
            </div>
            <div className="segmented" role="group" aria-label="Chart metric">
              <button
                type="button"
                aria-pressed={metric === 'orders'}
                onClick={() => setMetric('orders')}
              >
                Orders
              </button>
              <button
                type="button"
                aria-pressed={metric === 'value'}
                onClick={() => setMetric('value')}
              >
                Value
              </button>
            </div>
          </div>
          {stats ? (
            <DailyOrdersChart data={stats.daily} metric={metric} />
          ) : (
            <div className="skeleton" style={{ height: 250 }} />
          )}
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
                <span>
                  <strong>{prepaid}</strong>{' '}
                  <span className="faint">{pct(prepaid, paymentTotal)}%</span>
                </span>
              </div>
              <div>
                <span>
                  <span className="swatch" style={{ background: 'var(--series-2)' }} />
                  Cash on delivery
                </span>
                <span>
                  <strong>{cod}</strong> <span className="faint">{pct(cod, paymentTotal)}%</span>
                </span>
              </div>
            </div>
          </section>
          <section className="card grow">
            <div className="card-head">
              <h2>Order status</h2>
              <Link to="/orders/all" className="card-sub">
                Filter list
              </Link>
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

        <section className="card span-2">
          <div className="card-head">
            <h2>Recent orders</h2>
            <Link to="/orders/all">View all orders →</Link>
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
                    <th>Destination</th>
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
                          {order.orderNo}
                        </Link>
                      </td>
                      <td>
                        <div className="cell-main">{order.customerName}</div>
                        <div className="cell-sub">{order.customerPhone}</div>
                      </td>
                      <td className="muted">
                        {order.shippingAddress.city}, {order.shippingAddress.state}
                      </td>
                      <td className="muted">
                        {new Date(order.orderDate).toLocaleString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </td>
                      <td>{order.paymentMode === 'cod' ? 'COD' : 'Prepaid'}</td>
                      <td>
                        <StatusBadge status={order.status} />
                      </td>
                      <td className="num strong">{formatPaise(order.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Quick actions</h2>
          </div>
          <div className="quick">
            <Link to="/orders/new" className="quick-item">
              <span className="quick-icon blue">
                <PlusIcon />
              </span>
              <span>
                <strong>Create an order</strong>
                <small>Manual entry with live totals</small>
              </span>
            </Link>
            <Link to="/orders/import" className="quick-item">
              <span className="quick-icon orange">
                <UploadIcon />
              </span>
              <span>
                <strong>Import from CSV</strong>
                <small>Up to 1,000 orders per file</small>
              </span>
            </Link>
            <Link to="/orders/all?payment=cod" className="quick-item">
              <span className="quick-icon violet">
                <WalletIcon />
              </span>
              <span>
                <strong>Review COD orders</strong>
                <small>{cod} cash-on-delivery orders</small>
              </span>
            </Link>
            <Link to="/system-health" className="quick-item">
              <span className="quick-icon aqua">
                <CalendarIcon />
              </span>
              <span>
                <strong>System health</strong>
                <small>Status of all 9 services</small>
              </span>
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}

function Kpi({
  label,
  value,
  icon,
  tone,
  foot,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  tone: string;
  foot: ReactNode;
}) {
  return (
    <div className="kpi">
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        <span className={`kpi-icon ${tone}`}>{icon}</span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-hint">{foot}</div>
    </div>
  );
}

function Delta({ change, suffix }: { change: number | null; suffix: string }) {
  if (change === null) return <span className="faint">New activity · {suffix}</span>;
  const up = change >= 0;
  return (
    <span>
      <span className={`delta ${up ? 'up' : 'down'}`}>
        {up ? '▲' : '▼'} {Math.abs(change).toFixed(0)}%
      </span>{' '}
      <span className="faint">vs previous 7 days</span>
    </span>
  );
}

const svg = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};
const RupeeIcon = () => (
  <svg {...svg}>
    <path d="M6 4h12M6 9h12M14 4c3 0 4 2 4 5s-2 5-6 5H7l8 7" />
  </svg>
);
const CartIcon = () => (
  <svg {...svg}>
    <circle cx="9" cy="20" r="1.5" />
    <circle cx="18" cy="20" r="1.5" />
    <path d="M2 3h3l2.5 12h11l2-8H6.2" />
  </svg>
);
const WalletIcon = () => (
  <svg {...svg}>
    <rect x="3" y="6" width="18" height="14" rx="2" />
    <path d="M3 10h18M16 15h2M6 6l9-3 1 3" />
  </svg>
);
const CalendarIcon = () => (
  <svg {...svg}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);
