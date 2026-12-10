import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatInr, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { PAYMENT_TERMS, termsLabel, TREATMENT_SHORT } from '../../contacts/contactForm';
import { listContacts, listItems } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { GST_STATES } from '../../states';
import { computeGst, listGstRegistrations, listTaxRates } from '../../tax/taxApi';
import { STATE_NAMES, TREATMENT_LABELS } from '../../tax/taxLabels';
import { GstComputation } from '../../tax/taxTypes';
import {
  blankRow,
  dueDateFrom,
  invoiceFormFrom,
  InvoiceFormState,
  invoiceInput,
  InvoiceRow,
  lutValidOn,
  rowWithItem,
  treatmentFor,
} from '../invoiceForm';
import { createInvoice, getInvoice, postInvoice, updateInvoice } from '../invoicesApi';
import { InvoiceView } from '../invoiceTypes';

/** New invoice or edit a draft (Zoho invoice form: customer, dates, items grid, totals). */
export function InvoiceFormPage(): JSX.Element {
  const { id } = useParams();
  const { entity } = useEntity();
  const data = useAsync(
    async () => {
      const [invoice, customers, items, registrations, rates] = await Promise.all([
        id ? getInvoice(id) : Promise.resolve(null),
        listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
        listItems(entity.id, { use: 'sales', isActive: true, pageSize: 500 }),
        listGstRegistrations(entity.id),
        listTaxRates(entity.id),
      ]);
      return { invoice, customers: customers.items, items: items.items, registrations, rates };
    },
    `${entity.id}|${id ?? 'new'}`,
  );

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  if (data.data.invoice && data.data.invoice.status !== 'draft')
    return (
      <ErrorList
        errors={[
          `Invoice ${data.data.invoice.invoiceNo} is posted; it can only be voided or credited.`,
        ]}
      />
    );
  if (!data.data.registrations.length)
    return (
      <>
        <PageHeader title="New invoice" />
        <p className="notice warning">
          Add the company&apos;s GSTIN first:{' '}
          <Link to="/accounting/tax/gst">GST Registrations</Link>.
        </p>
      </>
    );
  return <InvoiceForm key={data.data.invoice?.id ?? 'new'} {...data.data} />;
}

type Setup = {
  invoice: InvoiceView | null;
  customers: Awaited<ReturnType<typeof listContacts>>['items'];
  items: Awaited<ReturnType<typeof listItems>>['items'];
  registrations: Awaited<ReturnType<typeof listGstRegistrations>>;
  rates: Awaited<ReturnType<typeof listTaxRates>>;
};

function InvoiceForm({ invoice, customers, items, registrations, rates }: Setup): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<InvoiceFormState>(() => invoiceFormFrom(invoice, todayIso()));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [gst, setGst] = useState<GstComputation | null>(null);

  const customer = customers.find((c) => c.id === form.customerId);
  const registration =
    registrations.find((r) => r.id === form.gstRegistrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const treatment = customer
    ? treatmentFor(customer.gstTreatment, lutValidOn(registration, form.invoiceDate))
    : 'b2c';
  const exporting = treatment.startsWith('export');
  const autoPlace = exporting
    ? '96'
    : (customer?.shippingAddress?.stateCode ?? customer?.placeOfSupply ?? registration.stateCode);
  const placeOfSupply = exporting ? '96' : form.placeOfSupply || autoPlace;
  const activeCustomers = customers.filter((c) => c.isActive || c.id === form.customerId);

  const set = <K extends keyof InvoiceFormState>(key: K, value: InvoiceFormState[K]) =>
    setForm((f) => {
      const next = { ...f, [key]: value };
      if ((key === 'invoiceDate' || key === 'termsDays') && !f.dueTouched)
        next.dueDate = dueDateFrom(next.invoiceDate, next.termsDays);
      return next;
    });
  const chooseCustomer = (customerId: string) => {
    const c = customers.find((x) => x.id === customerId);
    setForm((f) => {
      const termsDays = c?.paymentTermsDays != null ? String(c.paymentTermsDays) : '';
      return {
        ...f,
        customerId,
        termsDays,
        placeOfSupply: '',
        dueDate: f.dueTouched ? f.dueDate : dueDateFrom(f.invoiceDate, termsDays),
      };
    });
  };
  const setRow = (key: number, change: Partial<InvoiceRow>) =>
    setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...change } : r)) }));
  const chooseItem = (key: number, itemId: string) =>
    setForm((f) => ({
      ...f,
      rows: f.rows.map((r) =>
        r.key === key
          ? rowWithItem(
              r,
              items.find((i) => i.id === itemId),
            )
          : r,
      ),
    }));

  // Live GST: recompute on the service a moment after the user stops typing.
  const built = useMemo(() => invoiceInput(form), [form]);
  const previewKey = JSON.stringify([
    built.preview,
    treatment,
    placeOfSupply,
    registration.id,
    form.invoiceDate,
    customer?.gstin,
  ]);
  useEffect(() => {
    const ready =
      !!customer &&
      built.preview.length > 0 &&
      built.preview.every((l) => l.taxCode && l.taxableValuePaise !== undefined);
    if (!ready) {
      setGst(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      computeGst({
        entityId: entity.id,
        gstRegistrationId: registration.id,
        date: form.invoiceDate,
        direction: 'sale',
        treatment,
        counterpartyGstin: customer?.gstin ?? undefined,
        placeOfSupply,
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
    const { input, problems } = invoiceInput(form);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: InvoiceView | null = null;
    try {
      const body = {
        ...input,
        gstRegistrationId: registration.id,
        placeOfSupply: form.placeOfSupply || undefined,
      };
      saved = invoice
        ? await updateInvoice(invoice.id, invoice.version, body)
        : await createInvoice(entity.id, body);
      if (post) saved = await postInvoice(saved.id);
      navigate(`/accounting/invoices/${saved.id}`);
    } catch (error) {
      if (saved && post)
        // Saved as a draft but posting was refused: show why on the invoice page.
        navigate(`/accounting/invoices/${saved.id}`, { state: { errors: errorMessages(error) } });
      else {
        setErrors(errorMessages(error));
        window.scrollTo?.(0, 0);
      }
    } finally {
      setBusy(false);
    }
  }

  // GST preview lines follow the filled rows in order.
  const filledKeys = form.rows
    .filter((r) => r.itemId || r.description.trim() || r.price.trim())
    .map((r) => r.key);

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <PageHeader
        title={invoice ? 'Edit draft invoice' : 'New invoice'}
        actions={
          <>
            <Link
              className="button"
              to={invoice ? `/accounting/invoices/${invoice.id}` : '/accounting/invoices'}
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
            <select value={form.customerId} onChange={(e) => chooseCustomer(e.target.value)}>
              <option value="">Select a customer</option>
              {activeCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                  {c.gstin ? ` · ${c.gstin}` : ''}
                </option>
              ))}
            </select>
            {customers.length === 0 && (
              <span className="small">
                No customers yet. <Link to="/accounting/customers/new">Add one</Link>.
              </span>
            )}
          </label>
          <label>
            Invoice date*
            <input
              type="date"
              value={form.invoiceDate}
              onChange={(e) => set('invoiceDate', e.target.value)}
            />
          </label>
          <label>
            Terms
            <select value={form.termsDays} onChange={(e) => set('termsDays', e.target.value)}>
              {!PAYMENT_TERMS.some(([v]) => v === form.termsDays) && (
                <option value={form.termsDays}>{termsLabel(Number(form.termsDays))}</option>
              )}
              {PAYMENT_TERMS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <input
              type="date"
              value={form.dueDate}
              onChange={(e) =>
                setForm((f) => ({ ...f, dueDate: e.target.value, dueTouched: true }))
              }
            />
          </label>
          <label>
            Reference / PO#
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          {registrations.length > 1 && (
            <label>
              Our GSTIN
              <select
                value={registration.id}
                onChange={(e) => set('gstRegistrationId', e.target.value)}
              >
                {registrations.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.gstin} ({r.stateCode})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Place of supply
            <select
              value={exporting ? '96' : form.placeOfSupply}
              disabled={exporting}
              onChange={(e) => set('placeOfSupply', e.target.value)}
            >
              <option value="">
                Automatic ({autoPlace} · {STATE_NAMES[autoPlace] ?? ''})
              </option>
              {GST_STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {code} · {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {customer && (
          <p className="muted small">
            {TREATMENT_SHORT[customer.gstTreatment]}
            {customer.gstin && ` · GSTIN ${customer.gstin}`} · {TREATMENT_LABELS[treatment]}
            {customer.creditLimitPaise
              ? ` · credit limit ${formatInr(customer.creditLimitPaise)}`
              : ''}{' '}
            {customer.creditHold && (
              <Badge tone="danger">On credit hold: posting will be refused</Badge>
            )}
          </p>
        )}
      </section>

      <section className="card flush">
        <table className="lines invoice-lines">
          <thead>
            <tr>
              <th>Item</th>
              <th>Description</th>
              <th>HSN/SAC</th>
              <th className="num">Qty</th>
              <th className="num">Rate ₹</th>
              <th className="num">Discount ₹</th>
              <th>Tax</th>
              <th className="num">Amount</th>
              <th aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {form.rows.map((row, i) => {
              const at = filledKeys.indexOf(row.key);
              const result = at >= 0 ? gst?.lines[at] : undefined;
              return (
                <tr key={row.key}>
                  <td>
                    <select
                      aria-label={`Item for line ${i + 1}`}
                      value={row.itemId}
                      onChange={(e) => chooseItem(row.key, e.target.value)}
                    >
                      <option value="">Custom line</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={`Description for line ${i + 1}`}
                      value={row.description}
                      onChange={(e) => setRow(row.key, { description: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`HSN for line ${i + 1}`}
                      className="code"
                      maxLength={8}
                      value={row.hsnSac}
                      onChange={(e) => setRow(row.key, { hsnSac: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Quantity for line ${i + 1}`}
                      className="num"
                      inputMode="decimal"
                      value={row.quantity}
                      onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Rate for line ${i + 1}`}
                      className="num"
                      inputMode="decimal"
                      value={row.price}
                      onChange={(e) => setRow(row.key, { price: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Discount for line ${i + 1}`}
                      className="num"
                      inputMode="decimal"
                      value={row.discount}
                      onChange={(e) => setRow(row.key, { discount: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={`Tax for line ${i + 1}`}
                      value={row.taxCode}
                      onChange={(e) => setRow(row.key, { taxCode: e.target.value })}
                    >
                      <option value="">Select</option>
                      {rates.map((r) => (
                        <option key={r.id} value={r.code}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">{result ? formatInr(result.taxablePaise) : ''}</td>
                  <td>
                    {form.rows.length > 1 && (
                      <button
                        type="button"
                        className="icon"
                        aria-label={`Remove line ${i + 1}`}
                        onClick={() =>
                          setForm((f) => ({ ...f, rows: f.rows.filter((r) => r.key !== row.key) }))
                        }
                      >
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="pad">
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, rows: [...f.rows, blankRow()] }))}
          >
            + Add line
          </button>
        </div>
      </section>

      <div className="grid two">
        <section className="card stack">
          <label>
            Customer notes
            <textarea
              rows={2}
              value={form.customerNotes}
              placeholder="Thanks for your business."
              onChange={(e) => set('customerNotes', e.target.value)}
            />
          </label>
          <label>
            Terms and conditions
            <textarea rows={2} value={form.terms} onChange={(e) => set('terms', e.target.value)} />
          </label>
        </section>
        <section className="card totals" aria-label="Invoice totals">
          <label className="pair-even">
            Overall discount ₹
            <input
              className="num"
              inputMode="decimal"
              value={form.overallDiscount}
              onChange={(e) => set('overallDiscount', e.target.value)}
            />
          </label>
          {gst ? (
            <dl>
              <dt>Taxable value</dt>
              <dd>{formatInr(gst.totals.taxablePaise)}</dd>
              {gst.totals.cgstPaise > 0 && (
                <>
                  <dt>CGST</dt>
                  <dd>{formatInr(gst.totals.cgstPaise)}</dd>
                  <dt>SGST</dt>
                  <dd>{formatInr(gst.totals.sgstPaise)}</dd>
                </>
              )}
              {gst.totals.igstPaise > 0 && (
                <>
                  <dt>IGST</dt>
                  <dd>{formatInr(gst.totals.igstPaise)}</dd>
                </>
              )}
              {gst.totals.cessPaise > 0 && (
                <>
                  <dt>Cess</dt>
                  <dd>{formatInr(gst.totals.cessPaise)}</dd>
                </>
              )}
              {gst.totals.roundOffPaise !== 0 && (
                <>
                  <dt>Round off</dt>
                  <dd>{formatInr(gst.totals.roundOffPaise)}</dd>
                </>
              )}
              <dt className="grand">Total</dt>
              <dd className="grand">{formatInr(gst.totals.totalPaise)}</dd>
            </dl>
          ) : (
            <p className="muted small">
              Choose a customer and fill a line to see the tax and total.
            </p>
          )}
          {gst && gst.issues.length > 0 && (
            <ul className="small">
              {gst.issues.map((issue, i) => (
                <li key={i} className={issue.level === 'error' ? 'danger' : 'muted'}>
                  {issue.line ? `Line ${issue.line}: ` : ''}
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
          {gst?.zeroRated && <p className="muted small">Zero-rated under LUT: no GST charged.</p>}
          {gst?.einvoiceRequired && (
            <p className="muted small">E-invoice (IRN) needed for this invoice.</p>
          )}
        </section>
      </div>
    </form>
  );
}
