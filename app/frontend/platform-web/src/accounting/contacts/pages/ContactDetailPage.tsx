import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { DEDUCTEE_KIND_LABELS, STATE_NAMES } from '../../tax/taxLabels';
import { addressLine, MSME_LABELS, termsLabel, TREATMENT_LABELS } from '../contactForm';
import { deleteContact, getContact, updateContact } from '../contactsApi';
import { STATUS_LABELS, STATUS_TONES } from '../../invoices/invoiceForm';
import { listInvoices } from '../../invoices/invoicesApi';
import { useEntity } from '../../entityContext';
import { Address, ContactKind } from '../contactTypes';
import { StatementCard } from '../../documents/components/StatementCard';
import { VendorBillsCard } from '../../purchases/components/VendorBillsCard';

/** One customer or vendor: details, addresses, persons; edit, deactivate, delete. */
export function ContactDetailPage({ kind }: { kind: ContactKind }): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { entity } = useEntity();
  const data = useAsync(() => getContact(id), id);
  const invoices = useAsync(
    () =>
      kind === 'customer'
        ? listInvoices(entity.id, { customerId: id, pageSize: 20 })
        : Promise.resolve(null),
    `${id}|invoices`,
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const base = kind === 'customer' ? '/accounting/customers' : '/accounting/vendors';

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const c = data.data;

  async function toggleActive() {
    setErrors([]);
    try {
      data.setData(await updateContact(c.id, c.version, { isActive: !c.isActive }));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function remove() {
    setErrors([]);
    try {
      await deleteContact(c.id);
      navigate(base);
    } catch (error) {
      setConfirmDelete(false);
      setErrors(errorMessages(error));
    }
  }

  const address = (a: Address | null) =>
    a ? (
      <>
        {a.attention && <div>{a.attention}</div>}
        <div>{addressLine(a, a.stateCode ? STATE_NAMES[a.stateCode] : undefined)}</div>
        {a.phone && <div className="muted">{a.phone}</div>}
      </>
    ) : (
      <span className="muted">Not given</span>
    );

  return (
    <>
      <PageHeader
        title={
          <>
            {c.displayName}{' '}
            {c.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>}{' '}
            {c.creditHold && <Badge tone="danger">On credit hold</Badge>}
          </>
        }
        subtitle={[c.isCustomer && 'Customer', c.isVendor && 'Vendor']
          .filter(Boolean)
          .join(' and ')}
        actions={
          <>
            <Link className="button" to={base}>
              Back
            </Link>
            <button type="button" onClick={toggleActive}>
              {c.isActive ? 'Mark inactive' : 'Mark active'}
            </button>
            <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
            <Link className="button primary" to={`${base}/${c.id}/edit`}>
              Edit
            </Link>
          </>
        }
      />
      <ErrorList errors={errors} />
      <div className="grid two">
        <section className="card details">
          <h3>Details</h3>
          <dl>
            <dt>Company</dt>
            <dd>{c.companyName ?? '—'}</dd>
            <dt>Email</dt>
            <dd>{c.email ?? '—'}</dd>
            <dt>Phone</dt>
            <dd>{c.phone ?? '—'}</dd>
            <dt>GST treatment</dt>
            <dd>{TREATMENT_LABELS[c.gstTreatment]}</dd>
            <dt>GSTIN</dt>
            <dd>{c.gstin ?? '—'}</dd>
            <dt>PAN</dt>
            <dd>{c.pan ?? '—'}</dd>
            <dt>Place of supply</dt>
            <dd>
              {c.placeOfSupply ? `${c.placeOfSupply} · ${STATE_NAMES[c.placeOfSupply] ?? ''}` : '—'}
            </dd>
            <dt>Payment terms</dt>
            <dd>{termsLabel(c.paymentTermsDays)}</dd>
            {c.isCustomer && (
              <>
                <dt>Credit limit</dt>
                <dd>{c.creditLimitPaise ? formatInr(c.creditLimitPaise) : 'No limit'}</dd>
              </>
            )}
            {c.isVendor && (
              <>
                <dt>TDS</dt>
                <dd>
                  {c.tdsSection ?? 'No default section'}
                  {c.deducteeKind && ` · ${DEDUCTEE_KIND_LABELS[c.deducteeKind]}`}
                </dd>
                <dt>MSME</dt>
                <dd>{c.msmeType ? `${MSME_LABELS[c.msmeType]} · ${c.udyamNumber}` : 'No'}</dd>
                <dt>Bank</dt>
                <dd>
                  {c.bankAccountNumber
                    ? `${c.bankName ?? ''} · A/c ••${c.bankAccountNumber.slice(-4)} · ${c.bankIfsc}`
                    : 'Not given (needed for payment runs)'}
                </dd>
              </>
            )}
            {Object.keys(c.externalRefs).length > 0 && (
              <>
                <dt>Linked ids</dt>
                <dd className="small">
                  {Object.entries(c.externalRefs)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(', ')}
                </dd>
              </>
            )}
            <dt>Added</dt>
            <dd>
              {formatDate(c.createdAt?.slice(0, 10))} · {c.source}
            </dd>
          </dl>
          {c.notes && <p className="muted">{c.notes}</p>}
        </section>
        <section className="card">
          <h3>Billing address</h3>
          {address(c.billingAddress)}
          <h3>Shipping address</h3>
          {address(c.shippingAddress)}
          <h3>Contact persons</h3>
          {c.contactPersons.length === 0 && <span className="muted">None</span>}
          <ul className="plain">
            {c.contactPersons.map((p, i) => (
              <li key={i}>
                <strong>{p.name}</strong> {p.isPrimary && <Badge tone="info">Primary</Badge>}
                <div className="muted small">
                  {[p.designation, p.email, p.phone].filter(Boolean).join(' · ')}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {kind === 'customer' && (
        <section className="card flush">
          <div className="group-head">
            <h2>Invoices</h2>
            <span className="actions">
              {invoices.data && invoices.data.counts.all > 0 && (
                <span className="muted small">
                  Outstanding{' '}
                  {formatInr(
                    invoices.data.items
                      .filter((i) => i.status === 'posted')
                      .reduce((t, i) => t + i.balancePaise, 0),
                  )}
                </span>
              )}
              <Link className="button" to="/accounting/invoices/new">
                + New invoice
              </Link>
            </span>
          </div>
          <ErrorList errors={invoices.errors} />
          {invoices.data && invoices.data.items.length === 0 && (
            <p className="muted pad">No invoices yet.</p>
          )}
          {invoices.data && invoices.data.items.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Invoice#</th>
                  <th>Status</th>
                  <th>Due</th>
                  <th className="num">Amount</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {invoices.data.items.map((i) => (
                  <tr key={i.id}>
                    <td>{formatDate(i.invoiceDate)}</td>
                    <td>
                      <Link to={`/accounting/invoices/${i.id}`}>{i.invoiceNo ?? 'Draft'}</Link>
                    </td>
                    <td>
                      <Badge tone={STATUS_TONES[i.displayStatus]}>
                        {STATUS_LABELS[i.displayStatus]}
                      </Badge>
                    </td>
                    <td>{formatDate(i.dueDate)}</td>
                    <td className="num">{formatInr(i.totalPaise)}</td>
                    <td className="num">
                      {i.status === 'posted' ? formatInr(i.balancePaise) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {kind === 'customer' && <StatementCard customerId={c.id} />}
      {kind === 'vendor' && <VendorBillsCard vendorId={c.id} />}
      {confirmDelete && (
        <Modal
          title={`Delete ${c.displayName}?`}
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button type="button" className="primary danger" onClick={remove}>
                Delete
              </button>
            </>
          }
        >
          <p>
            This removes the {kind} for good. If it has transactions, it cannot be deleted; mark it
            inactive instead.
          </p>
        </Modal>
      )}
    </>
  );
}
