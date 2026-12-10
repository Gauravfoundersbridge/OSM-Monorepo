import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { PO_STATUS_LABELS, PO_STATUS_TONES } from '../purchaseForm';
import { ListFilters, listPurchaseOrders } from '../purchasesApi';
import { PoTab } from '../purchaseTypes';

const PAGE_SIZE = 50;
const TABS: PoTab[] = [
  'all',
  'draft',
  'issued',
  'partially_received',
  'received',
  'partially_billed',
  'billed',
  'closed',
  'cancelled',
];

/** Purchase orders (Zoho "Purchase Orders"): where each order stands in receiving and billing. */
export function PurchaseOrdersPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<PoTab>>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(
    () => listPurchaseOrders(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<PoTab>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Purchase Orders"
        subtitle="Orders to vendors. Goods received post to Inventory; the bill clears them."
        actions={
          <Link className="button primary" to="/accounting/purchase-orders/new">
            + New purchase order
          </Link>
        }
      />
      <Tabs
        items={TABS.map((t) => ({
          value: t,
          label: t === 'all' ? 'All' : PO_STATUS_LABELS[t],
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
            placeholder="Order number, reference or vendor"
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
        <EmptyState title="No purchase orders here">
          {page.counts.all === 0 && (
            <p>
              <Link to="/accounting/purchase-orders/new">Raise your first purchase order</Link>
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
                  <th>PO#</th>
                  <th>Reference</th>
                  <th>Vendor</th>
                  <th>Status</th>
                  <th>Expected</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((p) => (
                  <tr key={p.id} className={p.status === 'cancelled' ? 'inactive' : ''}>
                    <td>{formatDate(p.poDate)}</td>
                    <td>
                      <Link to={`/accounting/purchase-orders/${p.id}`}>{p.poNo ?? 'Draft'}</Link>
                    </td>
                    <td className="small">{p.referenceNo ?? ''}</td>
                    <td>{p.vendorName}</td>
                    <td>
                      <Badge tone={PO_STATUS_TONES[p.displayStatus]}>
                        {PO_STATUS_LABELS[p.displayStatus]}
                      </Badge>
                    </td>
                    <td>{p.expectedDate ? formatDate(p.expectedDate) : ''}</td>
                    <td className="num">{formatInr(p.totalPaise)}</td>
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
