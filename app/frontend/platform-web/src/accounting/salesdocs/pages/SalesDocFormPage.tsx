import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listContacts, listItems } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { SalesLinesTable, SalesTotals } from '../../invoices/components/SalesLines';
import { lutValidOn, treatmentFor } from '../../invoices/invoiceForm';
import { useGstPreview } from '../../invoices/useGstPreview';
import { listGstRegistrations, listTaxRates } from '../../tax/taxApi';
import { STATE_NAMES, TREATMENT_LABELS } from '../../tax/taxLabels';
import {
  CHALLAN_TYPE_LABELS,
  KINDS,
  salesDocFormFrom,
  SalesDocFormState,
  salesDocInput,
} from '../salesDocForm';
import { createSalesDoc, getSalesDoc, salesDocAction, updateSalesDoc } from '../salesDocsApi';
import { ChallanType, SalesDocKind, SalesDocView } from '../salesDocTypes';

/** New estimate / sales order / challan, or edit one while it may be changed. */
export function SalesDocFormPage({ kind }: { kind: SalesDocKind }): JSX.Element {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { entity } = useEntity();
  const config = KINDS[kind];
  const data = useAsync(
    async () => {
      const [doc, customers, items, registrations, rates] = await Promise.all([
        id ? getSalesDoc(id) : Promise.resolve(null),
        listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
        listItems(entity.id, { use: 'sales', isActive: true, pageSize: 500 }),
        listGstRegistrations(entity.id),
        listTaxRates(entity.id),
      ]);
      return { doc, customers: customers.items, items: items.items, registrations, rates };
    },
    `${entity.id}|${kind}|${id ?? 'new'}`,
  );

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const { doc } = data.data;
  if (doc && !doc.actions.includes('edit'))
    return (
      <ErrorList
        errors={[`${config.one} ${doc.documentNo ?? ''} can no longer be changed.`.trim()]}
      />
    );
  if (!data.data.registrations.length)
    return (
      <>
        <PageHeader title={`New ${config.one}`} />
        <p className="notice warning">
          Add the company&apos;s GSTIN first:{' '}
          <Link to="/accounting/tax/gst">GST Registrations</Link>.
        </p>
      </>
    );
  return (
    <SalesDocForm
      key={doc?.id ?? 'new'}
      kind={kind}
      {...data.data}
      customerId={search.get('customerId') ?? ''}
    />
  );
}

type Setup = {
  kind: SalesDocKind;
  doc: SalesDocView | null;
  customers: Awaited<ReturnType<typeof listContacts>>['items'];
  items: Awaited<ReturnType<typeof listItems>>['items'];
  registrations: Awaited<ReturnType<typeof listGstRegistrations>>;
  rates: Awaited<ReturnType<typeof listTaxRates>>;
  customerId: string;
};

function SalesDocForm({ kind, doc, customers, items, registrations, rates, customerId }: Setup) {
  const config = KINDS[kind];
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<SalesDocFormState>(() =>
    salesDocFormFrom(doc, todayIso(), customerId),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const customer = customers.find((c) => c.id === form.customerId);
  const registration =
    registrations.find((r) => r.id === doc?.gstRegistrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const customerChanged = !doc || doc.customerId !== form.customerId;
  const treatment =
    !customerChanged && doc
      ? doc.gstTreatment
      : customer
        ? treatmentFor(customer.gstTreatment, lutValidOn(registration, form.documentDate))
        : 'b2c';
  const placeOfSupply =
    !customerChanged && doc
      ? doc.placeOfSupply
      : treatment.startsWith('export')
        ? '96'
        : (customer?.shippingAddress?.stateCode ??
          customer?.placeOfSupply ??
          registration.stateCode);

  const built = useMemo(() => salesDocInput(kind, form), [kind, form]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration.id,
    date: form.documentDate,
    treatment,
    placeOfSupply,
    counterpartyGstin: customer?.gstin,
    lines: built.preview,
    ready: !!customer,
  });

  const set = <K extends keyof SalesDocFormState>(key: K, value: SalesDocFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(issue: boolean) {
    const { input, problems } = salesDocInput(kind, form);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: SalesDocView | null = null;
    try {
      saved = doc
        ? await updateSalesDoc(doc.id, doc.version, input)
        : await createSalesDoc(entity.id, kind, input);
      if (issue && saved.status === 'draft') saved = await salesDocAction(saved.id, 'issue');
      navigate(`${config.path}/${saved.id}`);
    } catch (error) {
      if (saved)
        navigate(`${config.path}/${saved.id}`, { state: { errors: errorMessages(error) } });
      else {
        setErrors(errorMessages(error));
        window.scrollTo?.(0, 0);
      }
    } finally {
      setBusy(false);
    }
  }

  const activeCustomers = customers.filter((c) => c.isActive || c.id === form.customerId);
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <PageHeader
        title={doc ? `Edit ${doc.documentNo ?? `draft ${config.one}`}` : `New ${config.one}`}
        actions={
          <>
            <Link className="button" to={doc ? `${config.path}/${doc.id}` : config.path}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {doc && doc.status !== 'draft' ? 'Save' : 'Save as Draft'}
            </button>
            {(!doc || doc.status === 'draft') && (
              <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>
                {config.saveAndIssue}
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />

      <section className="card">
        <div className="grid">
          <label>
            Customer*
            <select value={form.customerId} onChange={(e) => set('customerId', e.target.value)}>
              <option value="">Select a customer</option>
              {activeCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                  {c.gstin ? ` · ${c.gstin}` : ''}
                </option>
              ))}
            </select>
          </label>
          {kind === 'challan' && (
            <label>
              Challan type*
              <select
                value={form.challanType}
                onChange={(e) => set('challanType', e.target.value as ChallanType)}
              >
                <option value="">Select</option>
                {Object.entries(CHALLAN_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {kind === 'estimate' ? 'Estimate' : kind === 'sales_order' ? 'Order' : 'Challan'} date*
            <input
              type="date"
              value={form.documentDate}
              onChange={(e) => set('documentDate', e.target.value)}
            />
          </label>
          {config.dateLabel && (
            <label>
              {config.dateLabel}
              <input
                type="date"
                min={form.documentDate}
                value={form.secondDate}
                onChange={(e) => set('secondDate', e.target.value)}
              />
            </label>
          )}
          <label>
            {kind === 'sales_order' ? 'Customer PO number' : 'Reference'}
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
        </div>
        {customer && (
          <p className="muted small">
            {TREATMENT_LABELS[treatment]} · place of supply {placeOfSupply}{' '}
            {STATE_NAMES[placeOfSupply] ?? ''}
            {kind === 'challan' &&
              ' · tax is shown for information; nothing is booked until invoiced'}
            {kind !== 'challan' && ' · nothing is booked until it becomes an invoice'}
          </p>
        )}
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
            <textarea rows={3} value={form.terms} onChange={(e) => set('terms', e.target.value)} />
          </label>
        </section>
        <SalesTotals gst={gst} label={`${config.one} totals`}>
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
