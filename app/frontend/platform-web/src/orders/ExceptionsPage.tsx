import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { errorMessages, listOrderExceptions } from './api';
import { formatDateTime } from './format';
import { sampleDataEnabled, sampleOrderList } from './sampleOrders';
import { SampleBanner } from './shared';
import { formatPaise } from './totals';
import { EXCEPTION_LABELS, OrderPage } from './types';

/** Orders with open exception flags (§5.1 Exceptions tab; GET /v1/orders/exceptions). */
export function ExceptionsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const code = params.get('exception') ?? '';
  const [data, setData] = useState<OrderPage | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    const fallback = () => sampleOrderList({ limit: 50 }, true);
    listOrderExceptions({ limit: 50 })
      .then((page) => (page.total === 0 && sampleDataEnabled() ? fallback() : page))
      .catch((error: unknown) => {
        if (sampleDataEnabled()) return fallback();
        throw error;
      })
      .then((page) => active && setData(page))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, []);

  async function loadMore() {
    if (!data?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = data.sample
        ? sampleOrderList({ limit: 50, cursor: data.nextCursor }, true)
        : await listOrderExceptions({ limit: 50, cursor: data.nextCursor });
      setData({ ...next, items: [...data.items, ...next.items] });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setLoadingMore(false);
    }
  }

  const facets = data?.facets.exception ?? {};
  const codes = [...new Set([...Object.keys(EXCEPTION_LABELS), ...Object.keys(facets)])];
  const items = (data?.items ?? []).filter((o) => !code || o.exceptions.includes(code));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Exceptions</h1>
          <p>
            Orders that need a person: unmapped SKUs, invalid addresses, failed labels and sync
            errors.
          </p>
        </div>
        <Link className="button" to="/orders/all">
          All orders
        </Link>
      </div>
      {data?.sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Exception type">
          <button
            type="button"
            role="tab"
            aria-selected={!code}
            className={!code ? 'active' : undefined}
            onClick={() => setParams({}, { replace: true })}
          >
            All <span className="count">{data?.total ?? '–'}</span>
          </button>
          {codes.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={code === c}
              className={code === c ? 'active' : undefined}
              onClick={() => setParams({ exception: c }, { replace: true })}
            >
              {EXCEPTION_LABELS[c] ?? c} <span className="count">{facets[c] ?? 0}</span>
            </button>
          ))}
        </div>
        {data && items.length === 0 ? (
          <div className="empty">
            <strong>No exceptions</strong>
            Every order is clean.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order no</th>
                  <th>Exceptions</th>
                  <th>Channel</th>
                  <th>Order date</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {items.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link className="mono" to={`/orders/${order.id}`}>
                        {order.orderNo}
                      </Link>
                    </td>
                    <td>
                      <div className="flags">
                        {order.exceptions.map((e) => (
                          <span key={e} className="flag critical">
                            {EXCEPTION_LABELS[e] ?? e}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="muted">{order.channel.toUpperCase()}</td>
                    <td className="muted">{formatDateTime(order.orderDate)}</td>
                    <td>
                      <div className="cell-main">{order.customerName}</div>
                      <div className="cell-sub">
                        {order.shippingAddress.city} · {order.shippingAddress.pincode}
                      </div>
                    </td>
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
        {data?.nextCursor && (
          <div className="pager">
            <span className="faint">
              Showing {data.items.length} of {data.total}
            </span>
            <button type="button" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </section>
    </>
  );
}
