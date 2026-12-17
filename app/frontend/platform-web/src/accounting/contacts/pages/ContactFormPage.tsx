import { CURRENCIES } from '../../fx/fxForm';
import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { GST_STATES } from '../../states';
import { tdsSections, validateGstin } from '../../tax/taxApi';
import { DEDUCTEE_KIND_LABELS } from '../../tax/taxLabels';
import { DeducteeKind, GstinCheck } from '../../tax/taxTypes';
import {
  blankPerson,
  contactFormFrom,
  ContactFormState,
  contactInput,
  MSME_LABELS,
  NEEDS_GSTIN,
  PAYMENT_TERMS,
  TREATMENT_LABELS,
} from '../contactForm';
import { createContact, getContact, updateContact } from '../contactsApi';
import { Address, Contact, ContactKind, GstTreatment, MsmeType } from '../contactTypes';

/** New or edit customer/vendor (Zoho contact form: details, GST, addresses, persons, terms). */
export function ContactFormPage({ kind }: { kind: ContactKind }): JSX.Element {
  const { id } = useParams();
  const contact = useAsync<Contact | null>(
    () => (id ? getContact(id) : Promise.resolve(null)),
    id ?? 'new',
  );
  if (contact.loading && !contact.data) return <Loading />;
  if (contact.errors.length) return <ErrorList errors={contact.errors} />;
  return <ContactForm key={contact.data?.id ?? 'new'} kind={kind} contact={contact.data} />;
}

function ContactForm({
  kind,
  contact,
}: {
  kind: ContactKind;
  contact: Contact | null;
}): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const sections = useAsync(() => tdsSections(), 'sections');
  const [form, setForm] = useState<ContactFormState>(() => contactFormFrom(contact, kind));
  const [check, setCheck] = useState<GstinCheck | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const base = kind === 'customer' ? '/accounting/customers' : '/accounting/vendors';
  const noun = kind === 'customer' ? 'customer' : 'vendor';
  const set = <K extends keyof ContactFormState>(key: K, value: ContactFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const needsGstin = NEEDS_GSTIN.includes(form.gstTreatment);

  const gstin = form.gstin.trim().toUpperCase();
  useEffect(() => {
    if (!needsGstin || gstin.length !== 15) {
      setCheck(null);
      return;
    }
    let active = true;
    validateGstin(gstin)
      .then((result) => {
        if (!active) return;
        setCheck(result);
        if (result.valid)
          setForm((f) => ({
            ...f,
            pan: f.pan || result.pan || '',
            placeOfSupply: f.placeOfSupply || result.stateCode || '',
          }));
      })
      .catch(() => active && setCheck(null));
    return () => {
      active = false;
    };
  }, [gstin, needsGstin]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = contactInput(form);
    if (check && !check.valid && needsGstin) problems.push(...check.problems);
    setErrors(problems);
    if (!input || problems.length) return window.scrollTo?.(0, 0);
    setSaving(true);
    try {
      const saved = contact
        ? await updateContact(contact.id, contact.version, input)
        : await createContact(entity.id, { ...input, isActive: undefined });
      navigate(`${base}/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setSaving(false);
    }
  }

  const setPerson = (key: number, change: Partial<(typeof form.persons)[number]>) =>
    set(
      'persons',
      form.persons.map((p) =>
        p.key === key ? { ...p, ...change } : change.isPrimary ? { ...p, isPrimary: false } : p,
      ),
    );

  return (
    <form onSubmit={submit}>
      <PageHeader
        title={contact ? `Edit ${contact.displayName}` : `New ${noun}`}
        actions={
          <>
            <Link className="button" to={contact ? `${base}/${contact.id}` : base}>
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />

      <section className="card">
        <div className="grid">
          <label>
            Display name*
            <input
              value={form.displayName}
              onChange={(e) => set('displayName', e.target.value)}
              placeholder="Shown on invoices and lists"
            />
          </label>
          <label>
            Company name
            <input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} />
          </label>
          <label>
            Email
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
          </label>
          <label>
            Phone
            <input value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </label>
        </div>
        <div className="choices">
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isCustomer}
              onChange={(e) => set('isCustomer', e.target.checked)}
            />
            Customer (we sell to them)
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isVendor}
              onChange={(e) => set('isVendor', e.target.checked)}
            />
            Vendor (we buy from them)
          </label>
        </div>
      </section>

      <section className="card">
        <h3>GST</h3>
        <div className="grid">
          <label>
            GST treatment*
            <select
              value={form.gstTreatment}
              onChange={(e) => set('gstTreatment', e.target.value as GstTreatment)}
            >
              {Object.entries(TREATMENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {needsGstin && (
            <label>
              GSTIN*
              <input
                maxLength={15}
                value={form.gstin}
                placeholder="07AAPFU0939F1ZX"
                onChange={(e) => set('gstin', e.target.value.toUpperCase())}
              />
              {check && (
                <span className={check.valid ? 'ok small' : 'danger small'} role="status">
                  {check.valid
                    ? `Valid · ${check.stateName} · PAN ${check.pan}`
                    : check.problems.join('; ')}
                </span>
              )}
            </label>
          )}
          <label>
            PAN
            <input
              maxLength={10}
              value={form.pan}
              onChange={(e) => set('pan', e.target.value.toUpperCase())}
            />
          </label>
          <label>
            Place of supply
            <select
              value={form.gstTreatment === 'overseas' ? '96' : form.placeOfSupply}
              disabled={form.gstTreatment === 'overseas'}
              onChange={(e) => set('placeOfSupply', e.target.value)}
            >
              <option value="">Automatic (GSTIN or address state)</option>
              {GST_STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {code} · {name}
                </option>
              ))}
              <option value="96">96 · Outside India</option>
            </select>
          </label>
          {form.gstTreatment === 'overseas' && (
            <label>
              Currency
              <select value={form.currency} onChange={(e) => set('currency', e.target.value)}>
                <option value="INR">INR · Indian rupee</option>
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
              <span className="small muted">
                Invoices and bills for this party are made in this currency; Books keeps the rupee
                value too. Fixed once they have transactions.
              </span>
            </label>
          )}
        </div>
      </section>

      <section className="card">
        <div className="grid two">
          <AddressFields
            title="Billing address"
            address={form.billing}
            onChange={(a) => set('billing', a)}
          />
          <AddressFields
            title="Shipping address"
            address={form.shipping}
            onChange={(a) => set('shipping', a)}
            copyFrom={() => set('shipping', { ...form.billing })}
          />
        </div>
      </section>

      <section className="card">
        <h3>Contact persons</h3>
        {form.persons.length > 0 && (
          <table className="lines">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Designation</th>
                <th>Primary</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {form.persons.map((p, i) => (
                <tr key={p.key}>
                  <td>
                    <input
                      aria-label={`Person ${i + 1} name`}
                      value={p.name}
                      onChange={(e) => setPerson(p.key, { name: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Person ${i + 1} email`}
                      value={p.email}
                      onChange={(e) => setPerson(p.key, { email: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Person ${i + 1} phone`}
                      value={p.phone}
                      onChange={(e) => setPerson(p.key, { phone: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Person ${i + 1} designation`}
                      value={p.designation}
                      onChange={(e) => setPerson(p.key, { designation: e.target.value })}
                    />
                  </td>
                  <td className="center">
                    <input
                      type="radio"
                      name="primary-person"
                      aria-label={`Person ${i + 1} primary`}
                      checked={p.isPrimary}
                      onChange={() => setPerson(p.key, { isPrimary: true })}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove person ${i + 1}`}
                      onClick={() =>
                        set(
                          'persons',
                          form.persons.filter((x) => x.key !== p.key),
                        )
                      }
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <button
          type="button"
          onClick={() => set('persons', [...form.persons, blankPerson(form.persons.length === 0)])}
        >
          + Add contact person
        </button>
      </section>

      <section className="card">
        <h3>Terms</h3>
        <div className="grid">
          <label>
            Payment terms
            <select
              value={
                PAYMENT_TERMS.some(([v]) => v === form.paymentTermsDays)
                  ? form.paymentTermsDays
                  : 'custom'
              }
              onChange={(e) =>
                set('paymentTermsDays', e.target.value === 'custom' ? '7' : e.target.value)
              }
            >
              {PAYMENT_TERMS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
              <option value="custom">Custom days</option>
            </select>
          </label>
          {!PAYMENT_TERMS.some(([v]) => v === form.paymentTermsDays) && (
            <label>
              Days to pay
              <input
                inputMode="numeric"
                value={form.paymentTermsDays}
                onChange={(e) => set('paymentTermsDays', e.target.value)}
              />
            </label>
          )}
          {form.isCustomer && (
            <>
              <label>
                Credit limit (₹)
                <input
                  inputMode="decimal"
                  value={form.creditLimit}
                  placeholder="No limit"
                  onChange={(e) => set('creditLimit', e.target.value)}
                />
              </label>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={form.creditHold}
                  onChange={(e) => set('creditHold', e.target.checked)}
                />
                On credit hold (no new invoices)
              </label>
            </>
          )}
        </div>
      </section>

      {form.isVendor && (
        <section className="card">
          <h3>Vendor tax details</h3>
          <div className="grid">
            <label>
              TDS deductee type
              <select
                value={form.deducteeKind}
                onChange={(e) => set('deducteeKind', e.target.value as DeducteeKind | '')}
              >
                <option value="">From PAN</option>
                {Object.entries(DEDUCTEE_KIND_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Default TDS section
              <select value={form.tdsSection} onChange={(e) => set('tdsSection', e.target.value)}>
                <option value="">No TDS</option>
                {(sections.data ?? []).map((s) => (
                  <option key={s.section} value={s.section}>
                    {s.section} · {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              MSME type
              <select
                value={form.msmeType}
                onChange={(e) => set('msmeType', e.target.value as MsmeType | '')}
              >
                <option value="">Not MSME</option>
                {Object.entries(MSME_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {form.msmeType && (
              <label>
                Udyam number
                <input
                  value={form.udyamNumber}
                  placeholder="UDYAM-MH-01-0001234"
                  onChange={(e) => set('udyamNumber', e.target.value.toUpperCase())}
                />
              </label>
            )}
          </div>
        </section>
      )}

      {form.isVendor && (
        <section className="card">
          <h3>Bank details (for payment runs)</h3>
          <div className="grid">
            <label>
              Account holder name
              <input
                value={form.bankAccountName}
                onChange={(e) => set('bankAccountName', e.target.value)}
              />
            </label>
            <label>
              Account number
              <input
                inputMode="numeric"
                value={form.bankAccountNumber}
                onChange={(e) => set('bankAccountNumber', e.target.value)}
              />
            </label>
            <label>
              IFSC
              <input
                value={form.bankIfsc}
                placeholder="HDFC0001234"
                maxLength={11}
                onChange={(e) => set('bankIfsc', e.target.value.toUpperCase())}
              />
            </label>
            <label>
              Bank
              <input value={form.bankName} onChange={(e) => set('bankName', e.target.value)} />
            </label>
          </div>
        </section>
      )}

      <section className="card">
        <label>
          Notes
          <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
        {contact && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Active
          </label>
        )}
      </section>
    </form>
  );
}

function AddressFields({
  title,
  address,
  onChange,
  copyFrom,
}: {
  title: string;
  address: Address;
  onChange: (address: Address) => void;
  copyFrom?: () => void;
}): JSX.Element {
  const set = (key: keyof Address, value: string) => onChange({ ...address, [key]: value });
  return (
    <fieldset className="stack">
      <legend>
        {title}
        {copyFrom && (
          <button type="button" className="link small" onClick={copyFrom}>
            Copy billing address
          </button>
        )}
      </legend>
      <input
        aria-label={`${title} attention`}
        placeholder="Attention"
        value={address.attention ?? ''}
        onChange={(e) => set('attention', e.target.value)}
      />
      <input
        aria-label={`${title} line 1`}
        placeholder="Street, building"
        value={address.line1 ?? ''}
        onChange={(e) => set('line1', e.target.value)}
      />
      <input
        aria-label={`${title} line 2`}
        placeholder="Area, landmark"
        value={address.line2 ?? ''}
        onChange={(e) => set('line2', e.target.value)}
      />
      <div className="pair-even">
        <input
          aria-label={`${title} city`}
          placeholder="City"
          value={address.city ?? ''}
          onChange={(e) => set('city', e.target.value)}
        />
        <input
          aria-label={`${title} PIN code`}
          placeholder="PIN code"
          inputMode="numeric"
          maxLength={6}
          value={address.pincode ?? ''}
          onChange={(e) => set('pincode', e.target.value)}
        />
      </div>
      <select
        aria-label={`${title} state`}
        value={address.stateCode ?? ''}
        onChange={(e) => set('stateCode', e.target.value)}
      >
        <option value="">State</option>
        {GST_STATES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <input
        aria-label={`${title} phone`}
        placeholder="Phone"
        value={address.phone ?? ''}
        onChange={(e) => set('phone', e.target.value)}
      />
    </fieldset>
  );
}
