import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, listCustomers } from './api';
import { DebouncedInput } from './DebouncedInput';
import { formatDate } from './format';
import { sampleCustomers, sampleDataEnabled } from './sampleOrders';
import { SampleBanner } from './shared';
import { formatPaise } from './totals';
import { Customer, ListResponse } from './types';

/** Customers (§7.5) from GET /v1/customers; phone and email arrive masked from the API. */
export function CustomersPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [data, setData] = useState<ListResponse<Customer> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    listCustomers({ search: search || undefined, limit: 50 })
      .then((page) =>
        page.total === 0 && !search && sampleDataEnabled() ? sampleCustomers() : page,
      )
      .catch((error: unknown) => {
        if (sampleDataEnabled()) return sampleCustomers(search);
        throw error;
      })
      .then((page) => active && setData(page))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [search]);

  async function loadMore() {
    if (!data?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = await listCustomers({
        search: search || undefined,
        cursor: data.nextCursor,
        limit: 50,
      });
      setData({ ...next, items: [...data.items, ...next.items] });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setLoadingMore(false);
    }
  }

  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customers</h1>
          <p>One record per customer across channels. Phone and email are masked.</p>
        </div>
      </div>
      {data?.sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="toolbar">
          <div className="filters">
            <DebouncedInput
              type="search"
              aria-label="Search customers"
              placeholder="Search name, phone or email"
              value={search}
              onCommit={(value) => setParams(value ? { q: value } : {}, { replace: true })}
            />
          </div>
          <span className="faint">
            {data ? `${data.total.toLocaleString('en-IN')} customers` : 'Loading…'}
          </span>
        </div>
        {data && items.length === 0 ? (
          <div className="empty">
            <strong>No customers found</strong>
            {search ? 'Try a different search.' : 'Customers are created from orders.'}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>Email</th>
                  <th>City · state</th>
                  <th>First order</th>
                  <th>Last order</th>
                  <th className="num">Orders</th>
                  <th className="num">Lifetime value</th>
                  <th>Tags</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-main">{c.name}</td>
                    <td className="mono muted">{c.phone}</td>
                    <td className="muted">{c.email ?? '—'}</td>
                    <td className="muted">
                      {[c.city, c.state].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="muted">{formatDate(c.firstOrderAt)}</td>
                    <td className="muted">{formatDate(c.lastOrderAt)}</td>
                    <td className="num">{c.orderCount ?? '—'}</td>
                    <td className="num">
                      {c.lifetimeValuePaise != null ? formatPaise(c.lifetimeValuePaise) : '—'}
                    </td>
                    <td>
                      {c.tags?.length ? (
                        c.tags.map((t) => (
                          <span key={t} className="tag-chip">
                            {t}
                          </span>
                        ))
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data?.nextCursor && !data.sample && (
          <div className="pager">
            <span className="faint">
              Showing {items.length} of {data.total}
            </span>
            <button type="button" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
        <p className="faint row-gap">
          Returns, RTO count, blocklist and merge duplicates arrive in Phase 7.
        </p>
      </section>
    </>
  );
}
