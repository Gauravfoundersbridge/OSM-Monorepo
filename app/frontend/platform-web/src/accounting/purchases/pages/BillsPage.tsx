import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { BILL_STATUS_LABELS, BILL_STATUS_TONES } from '../purchaseForm';
import { listBills, ListFilters } from '../purchasesApi';
import { BillTab } from '../purchaseTypes';

const PAGE_SIZE = 50;
const TABS: BillTab[] = ['all', 'draft', 'open', 'overdue', 'partially_paid', 'paid', 'void'];
type Filters = ListFilters<BillTab> & { msme?: 'true'; dueBy?: string };

/** Bills (Zoho "Bills"): status tabs with counts, what we owe, MSME and due-by filters. */
export function BillsPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<Filters>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(() => listBills(entity.id, query), `${entity.id}|${JSON.stringify(query)}`);
  const update = (change: Partial<Filters>) => setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Bills"
        subtitle={
          page ? (
            <>
              Vendor bills. Outstanding payables:{' '}
              <strong>{formatInr(page.outstandingPaise)}</strong>
            </>
          ) : (
            'Vendor bills.'
          )
        }
        actions={
          <Link className="button primary" to="/accounting/bills/new">
            + New bill
          </Link>
        }
      />
      <Tabs
        items={TABS.map((t) => ({
          value: t,
          label: t === 'all' ? 'All' : BILL_STATUS_LABELS[t],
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
            placeholder="Bill number, reference or vendor"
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
        <label>
          Due by
          <input
            type="date"
            value={filters.dueBy ?? ''}
            onChange={(e) => update({ dueBy: e.target.value || undefined })}
          />
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={filters.msme === 'true'}
            onChange={(e) => update({ msme: e.target.checked ? 'true' : undefined })}
          />
          MSME vendors only
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && (
        <EmptyState title="No bills here">
          {page.counts.all === 0 && (
            <p>
              <Link to="/accounting/bills/new">Record your first bill</Link>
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
                  <th>Bill#</th>
                  <th>Reference</th>
                  <th>Vendor</th>
                  <th>Status</th>
                  <th>Due date</th>
                  <th className="num">Amount</th>
                  <th className="num">Balance due</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((b) => (
                  <tr key={b.id} className={b.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(b.billDate)}</td>
                    <td>
                      <Link to={`/accounting/bills/${b.id}`}>{b.billNo}</Link>
                    </td>
                    <td className="small">{b.referenceNo ?? ''}</td>
                    <td>{b.vendorName}</td>
                    <td>
                      <Badge tone={BILL_STATUS_TONES[b.displayStatus]}>
                        {BILL_STATUS_LABELS[b.displayStatus]}
                      </Badge>
                    </td>
                    <td className={b.displayStatus === 'overdue' ? 'danger' : ''}>
                      {formatDate(b.dueDate)}
                      {b.msmeDueDate && b.status === 'posted' && (
                        <span className="small muted"> · MSME {formatDate(b.msmeDueDate)}</span>
                      )}
                    </td>
                    <td className="num">{formatInr(b.totalPaise)}</td>
                    <td className="num">
                      {b.status === 'posted' ? formatInr(b.balancePaise) : ''}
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
