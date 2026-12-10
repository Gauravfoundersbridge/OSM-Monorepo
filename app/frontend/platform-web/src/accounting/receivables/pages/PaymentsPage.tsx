import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { MODE_LABELS } from '../paymentForm';
import { ListFilters, listPayments } from '../receivablesApi';
import { PaymentTab } from '../receivableTypes';

const PAGE_SIZE = 50;
const TABS: Array<[PaymentTab, string]> = [
  ['all', 'All'],
  ['unapplied', 'With advance'],
  ['posted', 'Recorded'],
  ['void', 'Void'],
];

/** Payments received (Zoho "Payments Received"): tabs with counts, search, dates. */
export function PaymentsPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<PaymentTab>>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(
    () => listPayments(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<PaymentTab>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Payments Received"
        subtitle="Money from customers. A payment is posted when recorded; extra money stays as an advance."
        actions={
          <Link className="button primary" to="/accounting/payments-received/new">
            + Record payment
          </Link>
        }
      />
      <Tabs
        items={TABS.map(([value, label]) => ({ value, label, count: page?.counts[value] }))}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Payment number, reference or customer"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
        <label>
          From
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => update({ from: e.target.value || undefined })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => update({ to: e.target.value || undefined })}
          />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && (
        <EmptyState title="No payments here">
          {page.counts.all === 0 && (
            <p>
              <Link to="/accounting/payments-received/new">Record your first payment</Link>
            </p>
          )}
        </EmptyState>
      )}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payment#</th>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Mode</th>
                  <th className="num">Amount</th>
                  <th className="num">Unused</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((p) => (
                  <tr key={p.id} className={p.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(p.paymentDate)}</td>
                    <td>
                      <Link to={`/accounting/payments-received/${p.id}`}>{p.paymentNo}</Link>{' '}
                      {p.status === 'void' && <Badge tone="neutral">Void</Badge>}
                    </td>
                    <td className="small">{p.referenceNo ?? p.chequeNo ?? ''}</td>
                    <td>{p.customerName}</td>
                    <td className="small">{MODE_LABELS[p.mode]}</td>
                    <td className="num">{formatInr(p.amountPaise)}</td>
                    <td className="num">{p.unappliedPaise ? formatInr(p.unappliedPaise) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pager
            page={page.page}
            pageSize={page.pageSize}
            total={page.total}
            onPage={(p) => setFilters((f) => ({ ...f, page: p }))}
          />
        </>
      )}
    </>
  );
}
