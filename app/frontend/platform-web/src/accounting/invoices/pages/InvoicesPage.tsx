import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { STATUS_LABELS, STATUS_TONES } from '../invoiceForm';
import { InvoiceFilters, listInvoices } from '../invoicesApi';
import { InvoiceTab } from '../invoiceTypes';

const PAGE_SIZE = 50;
const TABS: InvoiceTab[] = ['all', 'draft', 'unpaid', 'overdue', 'partially_paid', 'paid', 'void'];

/** Invoices (Zoho "Invoices"): status tabs with counts, search, dates. */
export function InvoicesPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<InvoiceFilters>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(
    () => listInvoices(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<InvoiceFilters>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Invoices"
        subtitle="Bills to customers. Drafts get their number when posted; posted invoices write their journal."
        actions={
          <Link className="button primary" to="/accounting/invoices/new">
            + New invoice
          </Link>
        }
      />
      <Tabs
        items={TABS.map((t) => ({
          value: t,
          label: t === 'all' ? 'All' : STATUS_LABELS[t],
          count: page?.counts[t],
        }))}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Invoice number, reference or customer"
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
        <EmptyState title="No invoices here">
          {page.counts.all === 0 && (
            <p>
              <Link to="/accounting/invoices/new">Create your first invoice</Link>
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
                  <th>Invoice#</th>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Due date</th>
                  <th className="num">Amount</th>
                  <th className="num">Balance due</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((i) => (
                  <tr key={i.id} className={i.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(i.invoiceDate)}</td>
                    <td>
                      <Link to={`/accounting/invoices/${i.id}`}>{i.invoiceNo ?? 'Draft'}</Link>
                    </td>
                    <td className="small">{i.referenceNo ?? ''}</td>
                    <td>{i.customerName}</td>
                    <td>
                      <Badge tone={STATUS_TONES[i.displayStatus]}>
                        {STATUS_LABELS[i.displayStatus]}
                      </Badge>
                    </td>
                    <td className={i.displayStatus === 'overdue' ? 'danger' : ''}>
                      {formatDate(i.dueDate)}
                    </td>
                    <td className="num">{formatInr(i.totalPaise)}</td>
                    <td className="num">
                      {i.status === 'posted' ? formatInr(i.balancePaise) : ''}
                    </td>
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
