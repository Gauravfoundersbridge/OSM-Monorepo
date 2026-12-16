import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import {
  Badge,
  BadgeTone,
  EmptyState,
  ErrorList,
  Loading,
  Modal,
  PageHeader,
  Tabs,
} from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { PAYMENT_TERMS } from '../../contacts/contactForm';
import { listContacts, listItems } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { SalesLinesTable, SalesTotals } from '../../invoices/components/SalesLines';
import { lutValidOn, treatmentFor } from '../../invoices/invoiceForm';
import { useGstPreview } from '../../invoices/useGstPreview';
import { listGstRegistrations, listTaxRates } from '../../tax/taxApi';
import {
  FREQUENCY_LABELS,
  recurringFormFrom,
  RecurringFormState,
  recurringInput,
  scheduleLabel,
} from '../salesDocForm';
import {
  createRecurringInvoice,
  deleteRecurringInvoice,
  getRecurringInvoice,
  listRecurringInvoices,
  recurringAction,
  updateRecurringInvoice,
} from '../salesDocsApi';
import { Frequency, RecurringInvoice, RecurringInvoiceView } from '../salesDocTypes';

const PATH = '/accounting/recurring-invoices';
const STATUS_TONES: Record<RecurringInvoice['status'], BadgeTone> = {
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
};
const STATUS_LABELS: Record<RecurringInvoice['status'], string> = {
  active: 'Active',
  paused: 'Paused',
  ended: 'Ended',
};

/** Recurring Invoices list (Zoho): name, customer, schedule, next run, amount. */
export function RecurringInvoicesPage(): JSX.Element {
  const { entity } = useEntity();
  const [status, setStatus] = useState<'all' | RecurringInvoice['status']>('all');
  const data = useAsync(() => listRecurringInvoices(entity.id), `${entity.id}|recurring`);
  const all = data.data ?? [];
  const rows = status === 'all' ? all : all.filter((r) => r.status === status);
  const count = (s: RecurringInvoice['status']) => all.filter((r) => r.status === s).length;

  return (
    <>
      <PageHeader
        title="Recurring Invoices"
        subtitle="Invoices made on a schedule, every morning at 00:45, as drafts or posted."
        actions={
          <Link className="button primary" to={`${PATH}/new`}>
            + New recurring invoice
          </Link>
        }
      />
      <Tabs
        items={[
          { value: 'all', label: 'All', count: data.data ? all.length : undefined },
          ...(['active', 'paused', 'ended'] as const).map((s) => ({
            value: s,
            label: STATUS_LABELS[s],
            count: data.data ? count(s) : undefined,
          })),
        ]}
        value={status}
        onChange={(v) => setStatus(v as typeof status)}
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {data.data && rows.length === 0 && (
        <EmptyState title="No recurring invoices here">
          <p className="muted">
            For retainers, rent, subscriptions: anything billed on a schedule.
          </p>
        </EmptyState>
      )}
      {rows.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Customer</th>
                <th>Repeats</th>
                <th>Next invoice</th>
                <th>Makes</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === 'ended' ? 'inactive' : ''}>
                  <td>
                    <Link to={`${PATH}/${r.id}`}>{r.name}</Link>
                    {r.lastError && (
                      <div className="danger small" title={r.lastError}>
                        Last run had a problem
                      </div>
                    )}
                  </td>
                  <td>{r.customerName}</td>
                  <td className="small">{scheduleLabel(r.frequency, r.every)}</td>
                  <td>{formatDate(r.nextRunDate ?? undefined) || '—'}</td>
                  <td className="small">{r.action === 'post' ? 'Posted' : 'Drafts'}</td>
                  <td>
                    <Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>
                  </td>
                  <td className="num">{formatInr(r.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

/** New recurring invoice or edit one (not ended). */
export function RecurringInvoiceFormPage(): JSX.Element {
  const { id } = useParams();
  const { entity } = useEntity();
  const data = useAsync(
    async () => {
      const [profile, customers, items, registrations, rates] = await Promise.all([
        id ? getRecurringInvoice(id) : Promise.resolve(null),
        listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
        listItems(entity.id, { use: 'sales', isActive: true, pageSize: 500 }),
        listGstRegistrations(entity.id),
        listTaxRates(entity.id),
      ]);
      return { profile, customers: customers.items, items: items.items, registrations, rates };
    },
    `${entity.id}|recurring|${id ?? 'new'}`,
  );
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  if (data.data.profile?.status === 'ended')
    return <ErrorList errors={['This schedule has ended and can no longer be changed.']} />;
  if (!data.data.registrations.length)
    return (
      <p className="notice warning">
        Add the company&apos;s GSTIN first: <Link to="/accounting/tax/gst">GST Registrations</Link>.
      </p>
    );
  return <RecurringForm key={data.data.profile?.id ?? 'new'} {...data.data} />;
}

type Setup = {
  profile: RecurringInvoiceView | null;
  customers: Awaited<ReturnType<typeof listContacts>>['items'];
  items: Awaited<ReturnType<typeof listItems>>['items'];
  registrations: Awaited<ReturnType<typeof listGstRegistrations>>;
  rates: Awaited<ReturnType<typeof listTaxRates>>;
};

function RecurringForm({ profile, customers, items, registrations, rates }: Setup): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<RecurringFormState>(() =>
    recurringFormFrom(profile, todayIso()),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const customer = customers.find((c) => c.id === form.customerId);
  const registration = registrations.find((r) => r.isPrimary) ?? registrations[0];
  const treatment = customer
    ? treatmentFor(customer.gstTreatment, lutValidOn(registration, form.startDate))
    : 'b2c';
  const placeOfSupply = treatment.startsWith('export')
    ? '96'
    : (customer?.shippingAddress?.stateCode ?? customer?.placeOfSupply ?? registration.stateCode);
  const built = useMemo(() => recurringInput(form), [form]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration.id,
    date: form.startDate,
    treatment,
    placeOfSupply,
    counterpartyGstin: customer?.gstin,
    lines: built.preview,
    ready: !!customer,
  });
  const set = <K extends keyof RecurringFormState>(key: K, value: RecurringFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = recurringInput(form);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    try {
      const saved = profile
        ? await updateRecurringInvoice(profile.id, profile.version, input)
        : await createRecurringInvoice(entity.id, input);
      navigate(`${PATH}/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      <PageHeader
        title={profile ? `Edit ${profile.name}` : 'New recurring invoice'}
        actions={
          <>
            <Link className="button" to={profile ? `${PATH}/${profile.id}` : PATH}>
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          <label>
            Name*
            <input
              value={form.name}
              placeholder="e.g. Monthly retainer"
              onChange={(e) => set('name', e.target.value)}
            />
          </label>
          <label>
            Customer*
            <select value={form.customerId} onChange={(e) => set('customerId', e.target.value)}>
              <option value="">Select a customer</option>
              {customers
                .filter((c) => c.isActive || c.id === form.customerId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Repeat every
            <span className="pair-even">
              <input
                aria-label="Repeat every (number)"
                className="num"
                inputMode="numeric"
                value={form.every}
                onChange={(e) => set('every', e.target.value)}
              />
              <select
                aria-label="Repeat every (unit)"
                value={form.frequency}
                onChange={(e) => set('frequency', e.target.value as Frequency)}
              >
                {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label>
            Starts on*
            <input
              type="date"
              value={form.startDate}
              onChange={(e) => set('startDate', e.target.value)}
            />
          </label>
          <label>
            Ends on
            <input
              type="date"
              min={form.startDate}
              value={form.endDate}
              onChange={(e) => set('endDate', e.target.value)}
            />
          </label>
          <label>
            Payment terms
            <select value={form.termsDays} onChange={(e) => set('termsDays', e.target.value)}>
              {PAYMENT_TERMS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reference
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
        </div>
        <fieldset>
          <legend>Each invoice is</legend>
          <div className="choices">
            <label className="inline">
              <input
                type="radio"
                name="action"
                checked={form.action === 'draft'}
                onChange={() => set('action', 'draft')}
              />
              Saved as a draft for me to check and post
            </label>
            <label className="inline">
              <input
                type="radio"
                name="action"
                checked={form.action === 'post'}
                onChange={() => set('action', 'post')}
              />
              Posted at once (kept as a draft if posting is refused)
            </label>
          </div>
        </fieldset>
        {!form.endDate && <p className="muted small">No end date: it repeats until you stop it.</p>}
      </section>

      <SalesLinesTable
        rows={form.rows}
        items={items}
        rates={rates}
        gst={gst}
        onRows={(change) => setForm((f) => ({ ...f, rows: change(f.rows) }))}
      />

      <div className="grid two">
        <section className="card stack">
          <label>
            Customer notes
            <textarea
              rows={2}
              value={form.customerNotes}
              onChange={(e) => set('customerNotes', e.target.value)}
            />
          </label>
          <label>
            Terms and conditions
            <textarea rows={2} value={form.terms} onChange={(e) => set('terms', e.target.value)} />
          </label>
        </section>
        <SalesTotals gst={gst} label="Each invoice">
          <label className="pair-even">
            Overall discount ₹
            <input
              className="num"
              inputMode="decimal"
              value={form.overallDiscount}
              onChange={(e) => set('overallDiscount', e.target.value)}
            />
          </label>
        </SalesTotals>
      </div>
    </form>
  );
}

/** One schedule: what it makes, when next, the invoices so far; pause, resume, stop, run now. */
export function RecurringInvoiceDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const data = useAsync(() => getRecurringInvoice(id), id);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'stop' | 'delete' | null>(null);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const r = data.data;

  async function act(action: 'pause' | 'resume' | 'stop' | 'run') {
    setErrors([]);
    setBusy(true);
    try {
      data.setData(await recurringAction(r.id, action));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {r.name} <Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/customers/${r.customerId}`}>{r.customerName}</Link> ·{' '}
            {scheduleLabel(r.frequency, r.every)} from {formatDate(r.startDate)}
            {r.endDate ? ` to ${formatDate(r.endDate)}` : ', no end date'}
          </>
        }
        actions={
          <>
            <Link className="button" to={PATH}>
              Back
            </Link>
            {r.invoices.length === 0 && (
              <button type="button" className="danger" onClick={() => setConfirm('delete')}>
                Delete
              </button>
            )}
            {r.status !== 'ended' && (
              <>
                <Link className="button" to={`${PATH}/${r.id}/edit`}>
                  Edit
                </Link>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => setConfirm('stop')}
                >
                  Stop
                </button>
              </>
            )}
            {r.status === 'active' && (
              <button type="button" disabled={busy} onClick={() => act('pause')}>
                Pause
              </button>
            )}
            {r.status === 'paused' && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => act('resume')}
              >
                Resume
              </button>
            )}
            {r.status === 'active' && r.nextRunDate && r.nextRunDate <= todayIso() && (
              <button type="button" className="primary" disabled={busy} onClick={() => act('run')}>
                Run now
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {r.lastError && (
        <p className="notice warning">
          Last run: {r.lastError}. Fix it (e.g. make the customer active again); the next morning
          tries again, or use Run now.
        </p>
      )}
      <div className="grid two">
        <section className="card details">
          <h3>Schedule</h3>
          <dl>
            <dt>Next invoice</dt>
            <dd>{formatDate(r.nextRunDate ?? undefined) || '—'}</dd>
            <dt>Last invoice</dt>
            <dd>{formatDate(r.lastRunDate ?? undefined) || '—'}</dd>
            <dt>Invoices made</dt>
            <dd>{r.invoices.length}</dd>
            <dt>Each invoice is</dt>
            <dd>{r.action === 'post' ? 'Posted at once' : 'A draft to check'}</dd>
            <dt>Reference</dt>
            <dd>{r.referenceNo ?? '—'}</dd>
          </dl>
        </section>
        <section className="card totals" aria-label="Each invoice">
          <dl>
            <dt>Lines</dt>
            <dd>{r.lines.length}</dd>
            <dt className="grand">Amount (when saved)</dt>
            <dd className="grand">{formatInr(r.totalPaise)}</dd>
          </dl>
          <p className="muted small">
            Each invoice is worked out on its own date, with the rates of that day.
          </p>
        </section>
      </div>
      <section className="card flush">
        <h3 className="pad">Invoices made</h3>
        {r.invoices.length === 0 ? (
          <p className="muted small pad">None yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Invoice#</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {r.invoices.map((i) => (
                <tr key={i.id}>
                  <td>{formatDate(i.invoiceDate)}</td>
                  <td>
                    <Link to={`/accounting/invoices/${i.id}`}>{i.invoiceNo ?? 'Draft'}</Link>
                  </td>
                  <td className="small">
                    {{ draft: 'Draft', posted: 'Posted', void: 'Void' }[i.status] ?? i.status}
                  </td>
                  <td className="num">{formatInr(i.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {confirm && (
        <Modal
          title={confirm === 'stop' ? `Stop ${r.name}?` : `Delete ${r.name}?`}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                disabled={busy}
                onClick={() =>
                  confirm === 'stop'
                    ? act('stop')
                    : deleteRecurringInvoice(r.id)
                        .then(() => navigate(PATH))
                        .catch((error) => {
                          setConfirm(null);
                          setErrors(errorMessages(error));
                        })
                }
              >
                {confirm === 'stop' ? 'Stop' : 'Delete'}
              </button>
            </>
          }
        >
          <p>
            {confirm === 'stop'
              ? 'No more invoices will be made. Invoices already made stay as they are. This cannot be undone; pause instead if you may need it again.'
              : 'The schedule is removed. It has not made any invoices.'}
          </p>
        </Modal>
      )}
    </>
  );
}
