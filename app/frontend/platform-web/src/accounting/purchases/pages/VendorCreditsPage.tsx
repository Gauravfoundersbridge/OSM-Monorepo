import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CREDIT_STATUS, VENDOR_CREDIT_REASONS, vendorCreditStatus } from '../purchaseForm';
import { ListFilters, listVendorCredits } from '../purchasesApi';
import { VendorCreditTab } from '../purchaseTypes';

/** Vendor credits (Zoho "Vendor Credits"): returns and price cuts from vendors. */
export function VendorCreditsPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<VendorCreditTab>>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: 50 };
  const data = useAsync(
    () => listVendorCredits(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<VendorCreditTab>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;
  const tabs: VendorCreditTab[] = ['all', 'draft', 'open', 'closed', 'void'];

  return (
    <>
      <PageHeader
        title="Vendor Credits"
        subtitle="Credits from vendors for returns or price cuts. Apply them to bills or take a refund."
        actions={
          <Link className="button primary" to="/accounting/vendor-credits/new">
            + New vendor credit
          </Link>
        }
      />
      <Tabs
        items={tabs.map((t) => ({ value: t, label: t === 'all' ? 'All' : CREDIT_STATUS[t][0] }))}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Credit number, reference or vendor"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && <EmptyState title="No vendor credits here" />}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Credit#</th>
                  <th>Vendor</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((c) => {
                  const status = vendorCreditStatus(c);
                  return (
                    <tr key={c.id} className={c.status === 'void' ? 'inactive' : ''}>
                      <td>{formatDate(c.creditDate)}</td>
                      <td>
                        <Link to={`/accounting/vendor-credits/${c.id}`}>
                          {c.creditNo ?? 'Draft'}
                        </Link>
                      </td>
                      <td>{c.vendorName}</td>
                      <td className="small">{VENDOR_CREDIT_REASONS[c.reason]}</td>
                      <td>
                        <Badge tone={CREDIT_STATUS[status][1]}>{CREDIT_STATUS[status][0]}</Badge>
                      </td>
                      <td className="num">{formatInr(c.totalPaise)}</td>
                      <td className="num">
                        {c.status === 'posted' ? formatInr(c.balancePaise) : ''}
                      </td>
                    </tr>
                  );
                })}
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
