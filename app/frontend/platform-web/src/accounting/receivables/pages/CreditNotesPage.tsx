import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CREDIT_STATUS_LABELS, CREDIT_STATUS_TONES, REASON_LABELS } from '../paymentForm';
import { ListFilters, listCreditNotes } from '../receivablesApi';
import { CreditNoteTab } from '../receivableTypes';

const PAGE_SIZE = 50;
const TABS: CreditNoteTab[] = ['all', 'draft', 'open', 'closed', 'void'];

/** Credit notes (Zoho "Credit Notes"): tabs with counts, search, dates. */
export function CreditNotesPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<CreditNoteTab>>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(
    () => listCreditNotes(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<CreditNoteTab>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Credit Notes"
        subtitle="Returns, discounts after the sale, price corrections. Open = credit still to use or refund."
        actions={
          <Link className="button primary" to="/accounting/credit-notes/new">
            + New credit note
          </Link>
        }
      />
      <Tabs
        items={TABS.map((t) => ({
          value: t,
          label: t === 'all' ? 'All' : CREDIT_STATUS_LABELS[t],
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
            placeholder="Credit note, invoice number or customer"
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
        <EmptyState title="No credit notes here">
          <p className="muted">
            Usually made from an invoice: open it and choose <strong>Create credit note</strong>.
          </p>
        </EmptyState>
      )}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Credit note#</th>
                  <th>Invoice#</th>
                  <th>Customer</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((n) => (
                  <tr key={n.id} className={n.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(n.creditNoteDate)}</td>
                    <td>
                      <Link to={`/accounting/credit-notes/${n.id}`}>
                        {n.creditNoteNo ?? 'Draft'}
                      </Link>
                    </td>
                    <td className="small">{n.originalInvoiceNo ?? ''}</td>
                    <td>{n.customerName}</td>
                    <td className="small">{REASON_LABELS[n.reason]}</td>
                    <td>
                      <Badge tone={CREDIT_STATUS_TONES[n.displayStatus]}>
                        {CREDIT_STATUS_LABELS[n.displayStatus]}
                      </Badge>
                    </td>
                    <td className="num">{formatInr(n.totalPaise)}</td>
                    <td className="num">
                      {n.status === 'posted' ? formatInr(n.balancePaise) : ''}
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
