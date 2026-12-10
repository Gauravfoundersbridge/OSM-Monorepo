import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listContacts, listItems } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { SalesLinesTable, SalesTotals } from '../../invoices/components/SalesLines';
import { lutValidOn, treatmentFor } from '../../invoices/invoiceForm';
import { getInvoice, listInvoices } from '../../invoices/invoicesApi';
import { InvoiceView } from '../../invoices/invoiceTypes';
import { computeGst, listGstRegistrations, listTaxRates } from '../../tax/taxApi';
import { STATE_NAMES, TREATMENT_LABELS } from '../../tax/taxLabels';
import { GstComputation } from '../../tax/taxTypes';
import {
  creditNoteFormFrom,
  CreditNoteFormState,
  creditNoteInput,
  rowsFromInvoice,
} from '../creditNoteForm';
import { REASON_LABELS } from '../paymentForm';
import {
  createCreditNote,
  getCreditNote,
  postCreditNote,
  updateCreditNote,
} from '../receivablesApi';
import { CreditNoteReason, CreditNoteView } from '../receivableTypes';

/** New credit note (from an invoice or general) or edit a draft. */
export function CreditNoteFormPage(): JSX.Element {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { entity } = useEntity();
  const data = useAsync(
    async () => {
      const note = id ? await getCreditNote(id) : null;
      const invoiceId = note?.invoiceId ?? search.get('invoiceId');
      const [invoice, customers, items, registrations, rates] = await Promise.all([
        invoiceId ? getInvoice(invoiceId) : Promise.resolve(null),
        listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
        listItems(entity.id, { use: 'sales', pageSize: 500 }),
        listGstRegistrations(entity.id),
        listTaxRates(entity.id),
      ]);
      return {
        note,
        invoice,
        customers: customers.items,
        items: items.items,
        registrations,
        rates,
        customerId: search.get('customerId') ?? '',
      };
    },
    `${entity.id}|${id ?? 'new'}|${search.toString()}`,
  );

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  if (data.data.note && data.data.note.status !== 'draft')
    return (
      <ErrorList
        errors={[`Credit note ${data.data.note.creditNoteNo} is posted; it can only be voided.`]}
      />
    );
  if (!data.data.registrations.length)
    return (
      <p className="notice warning">
        Add the company&apos;s GSTIN first: <Link to="/accounting/tax/gst">GST Registrations</Link>.
      </p>
    );
  return <CreditNoteForm key={data.data.note?.id ?? 'new'} {...data.data} />;
}

type Setup = {
  note: CreditNoteView | null;
  invoice: InvoiceView | null;
  customers: Awaited<ReturnType<typeof listContacts>>['items'];
  items: Awaited<ReturnType<typeof listItems>>['items'];
  registrations: Awaited<ReturnType<typeof listGstRegistrations>>;
  rates: Awaited<ReturnType<typeof listTaxRates>>;
  customerId: string;
};

function CreditNoteForm(setup: Setup): JSX.Element {
  const { note, customers, items, registrations, rates } = setup;
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState<InvoiceView | null>(setup.invoice);
  const [form, setForm] = useState<CreditNoteFormState>(() =>
    creditNoteFormFrom(note, setup.invoice, todayIso(), setup.customerId),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [gst, setGst] = useState<GstComputation | null>(null);

  // The customer's posted invoices, to pick the one being corrected.
  const invoices = useAsync(
    async () =>
      form.customerId
        ? (
            await listInvoices(entity.id, { customerId: form.customerId, pageSize: 500 })
          ).items.filter((i) => i.status === 'posted')
        : [],
    `${entity.id}|${form.customerId}|posted`,
  );

  const customer = customers.find((c) => c.id === form.customerId);
  const registration =
    registrations.find((r) => r.id === (invoice?.gstRegistrationId ?? note?.gstRegistrationId)) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const treatment =
    invoice?.gstTreatment ??
    (customer
      ? treatmentFor(customer.gstTreatment, lutValidOn(registration, form.creditNoteDate))
      : 'b2c');
  const placeOfSupply =
    invoice?.placeOfSupply ??
    (treatment.startsWith('export')
      ? '96'
      : (customer?.shippingAddress?.stateCode ??
        customer?.placeOfSupply ??
        registration.stateCode));

  const set = <K extends keyof CreditNoteFormState>(key: K, value: CreditNoteFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function chooseInvoice(invoiceId: string) {
    setErrors([]);
    if (!invoiceId) {
      setInvoice(null);
      set('invoiceId', '');
      return;
    }
    try {
      const picked = await getInvoice(invoiceId);
      setInvoice(picked);
      setForm((f) => ({
        ...f,
        invoiceId,
        rows: rowsFromInvoice(picked),
        overallDiscount: picked.overallDiscountPaise
          ? paiseToInput(picked.overallDiscountPaise)
          : '',
      }));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  // Live GST, as on the invoice form.
  const built = useMemo(() => creditNoteInput(form, invoice), [form, invoice]);
  const previewKey = JSON.stringify([
    built.preview,
    treatment,
    placeOfSupply,
    registration.id,
    form.creditNoteDate,
    customer?.gstin,
  ]);
  useEffect(() => {
    const ready = !!customer && built.preview.length > 0 && built.preview.every((l) => l.taxCode);
    if (!ready) {
      setGst(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      computeGst({
        entityId: entity.id,
        gstRegistrationId: registration.id,
        date: form.creditNoteDate,
        direction: 'sale',
        treatment,
        counterpartyGstin: invoice?.customerGstin ?? customer?.gstin ?? undefined,
        placeOfSupply,
        reverseCharge: invoice?.reverseCharge,
        lines: built.preview,
      })
        .then((result) => active && setGst(result))
        .catch(() => active && setGst(null));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // previewKey captures every input of the computation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  async function save(post: boolean) {
    const { input, problems } = creditNoteInput(form, invoice);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: CreditNoteView | null = null;
    try {
      saved = note
        ? await updateCreditNote(note.id, note.version, input)
        : await createCreditNote(entity.id, input);
      if (post) saved = await postCreditNote(saved.id);
      navigate(`/accounting/credit-notes/${saved.id}`);
    } catch (error) {
      if (saved && post)
        navigate(`/accounting/credit-notes/${saved.id}`, {
          state: { errors: errorMessages(error) },
        });
      else {
        setErrors(errorMessages(error));
        window.scrollTo?.(0, 0);
      }
    } finally {
      setBusy(false);
    }
  }

  const invoiceTotal = invoice ? formatInr(invoice.totalPaise) : '';
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <PageHeader
        title={note ? 'Edit draft credit note' : 'New credit note'}
        actions={
          <>
            <Link
              className="button"
              to={
                note
                  ? `/accounting/credit-notes/${note.id}`
                  : invoice
                    ? `/accounting/invoices/${invoice.id}`
                    : '/accounting/credit-notes'
              }
            >
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              Save as Draft
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>
              Save and Post
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />

      <section className="card">
        <div className="grid">
          <label>
            Customer*
            <select
              value={form.customerId}
              disabled={!!invoice}
              onChange={(e) => {
                setInvoice(null);
                setForm((f) => ({ ...f, customerId: e.target.value, invoiceId: '' }));
              }}
            >
              <option value="">Select a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                  {c.gstin ? ` · ${c.gstin}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            Against invoice
            <select
              value={form.invoiceId}
              disabled={!form.customerId}
              onChange={(e) => void chooseInvoice(e.target.value)}
            >
              <option value="">None (general credit)</option>
              {invoice && !(invoices.data ?? []).some((i) => i.id === invoice.id) && (
                <option value={invoice.id}>{invoice.invoiceNo}</option>
              )}
              {(invoices.data ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoiceNo} · {formatDate(i.invoiceDate)} · {formatInr(i.totalPaise)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reason*
            <select
              value={form.reason}
              onChange={(e) => set('reason', e.target.value as CreditNoteReason)}
            >
              {Object.entries(REASON_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Credit note date*
            <input
              type="date"
              value={form.creditNoteDate}
              min={invoice?.invoiceDate}
              onChange={(e) => set('creditNoteDate', e.target.value)}
            />
          </label>
          <label>
            Reference
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
        </div>
        <p className="muted small">
          {TREATMENT_LABELS[treatment]} · place of supply {placeOfSupply}{' '}
          {STATE_NAMES[placeOfSupply] ?? ''}
          {invoice &&
            ` · from ${invoice.invoiceNo} (${invoiceTotal}): its lines are copied; change quantities or rates to what is being credited`}
          {' · '}
          {form.reason === 'sales_return'
            ? 'books to Sales returns'
            : 'books against the sales account'}
        </p>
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
            Notes
            <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </section>
        <SalesTotals gst={gst} label="Credit note totals">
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
