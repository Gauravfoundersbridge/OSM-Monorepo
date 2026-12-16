import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { MODE_LABELS } from '../../receivables/paymentForm';
import { ListFilters, listPaymentsMade } from '../purchasesApi';

type Tab = 'all' | 'posted' | 'unapplied' | 'void';

/** Payments made (Zoho "Payments Made"): money paid to vendors and what it settled. */
export function PaymentsMadePage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<Tab>>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: 50 };
  const data = useAsync(
    () => listPaymentsMade(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<Tab>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Payments Made"
        subtitle="Payments to vendors. Money not applied to a bill waits as a vendor advance."
        actions={
          <Link className="button primary" to="/accounting/payments-made/new">
            + Record payment
          </Link>
        }
      />
      <Tabs
        items={[
          { value: 'all' as Tab, label: 'All' },
          { value: 'posted' as Tab, label: 'Recorded' },
          { value: 'unapplied' as Tab, label: 'Advance left' },
          { value: 'void' as Tab, label: 'Void' },
        ]}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Payment number, reference or vendor"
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
      {page && page.total === 0 && <EmptyState title="No payments here" />}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payment#</th>
                  <th>Vendor</th>
                  <th>Mode</th>
                  <th>Reference</th>
                  <th className="num">Amount</th>
                  <th className="num">Unused</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((p) => (
                  <tr key={p.id} className={p.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(p.paymentDate)}</td>
                    <td>
                      <Link to={`/accounting/payments-made/${p.id}`}>{p.paymentNo}</Link>{' '}
                      {p.status === 'void' && <Badge tone="neutral">Void</Badge>}
                    </td>
                    <td>{p.vendorName}</td>
                    <td className="small">{MODE_LABELS[p.mode]}</td>
                    <td className="small">{p.referenceNo ?? ''}</td>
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
