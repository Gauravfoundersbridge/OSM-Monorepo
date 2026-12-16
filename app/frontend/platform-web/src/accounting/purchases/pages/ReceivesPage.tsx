import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { ListFilters, listReceives } from '../purchasesApi';

type Tab = 'all' | 'unbilled' | 'void';
const SOURCE_LABELS = { manual: 'Entered here', wms: 'Warehouse (WMS)', import: 'Import' } as const;

/** Goods received (Zoho "Purchase Receives"): stock in, waiting for or cleared by a bill. */
export function ReceivesPage(): JSX.Element {
  const { entity } = useEntity();
  const [tab, setTab] = useState<Tab>('all');
  const [filters, setFilters] = useState<ListFilters<'posted' | 'void'>>({ page: 1 });
  const query = {
    ...filters,
    pageSize: 50,
    ...(tab === 'unbilled' ? { unbilled: 'true' as const, status: 'posted' as const } : {}),
    ...(tab === 'void' ? { status: 'void' as const } : {}),
  };
  const data = useAsync(
    () => listReceives(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Goods Received"
        subtitle="Each receipt posts Dr Inventory, Cr Goods received not invoiced (GRNI) until the bill comes."
        actions={
          <Link className="button primary" to="/accounting/purchase-receives/new">
            + Record goods received
          </Link>
        }
      />
      <Tabs
        items={[
          { value: 'all' as Tab, label: 'All' },
          { value: 'unbilled' as Tab, label: 'Waiting for a bill' },
          { value: 'void' as Tab, label: 'Void' },
        ]}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setFilters((f) => ({ ...f, page: 1 }));
        }}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Receipt number, order or vendor"
            value={filters.search ?? ''}
            onChange={(e) =>
              setFilters((f) => ({ ...f, page: 1, search: e.target.value || undefined }))
            }
          />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && <EmptyState title="No goods received here" />}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Receipt#</th>
                  <th>Vendor</th>
                  <th>Purchase order</th>
                  <th>From</th>
                  <th className="num">Value</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((r) => (
                  <tr key={r.id} className={r.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(r.receiveDate)}</td>
                    <td>
                      <Link to={`/accounting/purchase-receives/${r.id}`}>{r.receiveNo}</Link>{' '}
                      {r.status === 'void' && <Badge tone="neutral">Void</Badge>}
                    </td>
                    <td>{r.vendorName}</td>
                    <td>
                      {r.purchaseOrderId && (
                        <Link to={`/accounting/purchase-orders/${r.purchaseOrderId}`}>
                          {r.purchaseOrderNo}
                        </Link>
                      )}
                    </td>
                    <td className="small">{SOURCE_LABELS[r.source]}</td>
                    <td className="num">{formatInr(r.valuePaise)}</td>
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
