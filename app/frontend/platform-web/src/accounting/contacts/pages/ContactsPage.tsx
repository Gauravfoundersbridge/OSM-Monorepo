import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { STATE_NAMES } from '../../tax/taxLabels';
import { ContactFilters, listContacts } from '../contactsApi';
import { termsLabel, TREATMENT_LABELS, TREATMENT_SHORT } from '../contactForm';
import { ContactKind, GstTreatment } from '../contactTypes';

const PAGE_SIZE = 50;
type Status = 'active' | 'inactive' | 'all';

/** Customers or vendors list (Zoho "Customers" / "Vendors"). */
export function ContactsPage({ kind }: { kind: ContactKind }): JSX.Element {
  const { entity } = useEntity();
  const [status, setStatus] = useState<Status>('active');
  const [filters, setFilters] = useState<ContactFilters>({ page: 1 });
  const query: ContactFilters = {
    ...filters,
    kind,
    pageSize: PAGE_SIZE,
    isActive: status === 'all' ? undefined : status === 'active',
  };
  const data = useAsync(
    () => listContacts(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ContactFilters>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const base = kind === 'customer' ? '/accounting/customers' : '/accounting/vendors';
  const noun = kind === 'customer' ? 'customer' : 'vendor';
  const page = data.data;

  return (
    <>
      <PageHeader
        title={kind === 'customer' ? 'Customers' : 'Vendors'}
        subtitle={
          kind === 'customer'
            ? 'People and businesses you sell to.'
            : 'Suppliers and service providers you buy from.'
        }
        actions={
          <Link className="button primary" to={`${base}/new`}>
            + New {noun}
          </Link>
        }
      />
      <Tabs
        items={[
          { value: 'active', label: 'Active' },
          { value: 'inactive', label: 'Inactive' },
          { value: 'all', label: 'All' },
        ]}
        value={status}
        onChange={(s) => {
          setStatus(s);
          update({});
        }}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Name, GSTIN, PAN, email or phone"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
        <label>
          GST treatment
          <select
            value={filters.gstTreatment ?? ''}
            onChange={(e) =>
              update({ gstTreatment: (e.target.value || undefined) as GstTreatment | undefined })
            }
          >
            <option value="">All</option>
            {Object.entries(TREATMENT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && (
        <EmptyState
          title={filters.search || filters.gstTreatment ? `No ${noun}s match` : `No ${noun}s yet`}
        >
          {!filters.search && !filters.gstTreatment && status === 'active' && (
            <p>
              <Link to={`${base}/new`}>Add your first {noun}</Link>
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
                  <th>Name</th>
                  <th>GSTIN / treatment</th>
                  <th>Place of supply</th>
                  <th>Email / phone</th>
                  <th>{kind === 'customer' ? 'Payment terms' : 'TDS'}</th>
                  {kind === 'customer' && <th className="num">Credit limit</th>}
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((c) => (
                  <tr key={c.id} className={c.isActive ? '' : 'inactive'}>
                    <td>
                      <Link to={`${base}/${c.id}`}>{c.displayName}</Link>
                      {c.companyName && c.companyName !== c.displayName && (
                        <div className="muted small">{c.companyName}</div>
                      )}
                    </td>
                    <td>
                      {c.gstin ?? <span className="muted">—</span>}
                      <div className="muted small">{TREATMENT_SHORT[c.gstTreatment]}</div>
                    </td>
                    <td>
                      {c.placeOfSupply
                        ? `${c.placeOfSupply} · ${STATE_NAMES[c.placeOfSupply] ?? ''}`
                        : ''}
                    </td>
                    <td className="small">
                      {c.email}
                      {c.phone && <div className="muted">{c.phone}</div>}
                    </td>
                    <td className="small">
                      {kind === 'customer'
                        ? termsLabel(c.paymentTermsDays)
                        : (c.tdsSection ?? <span className="muted">—</span>)}
                    </td>
                    {kind === 'customer' && (
                      <td className="num">
                        {c.creditLimitPaise ? formatInr(c.creditLimitPaise) : ''}
                        {c.creditHold && (
                          <div>
                            <Badge tone="danger">On hold</Badge>
                          </div>
                        )}
                      </td>
                    )}
                    <td>
                      {c.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>}
                      {c.isCustomer && c.isVendor && <span className="muted small"> · both</span>}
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
