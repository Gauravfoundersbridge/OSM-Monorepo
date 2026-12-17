import { isRate, toPaise } from '../../fx/fxForm';
import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import {
  MSME_LABELS,
  PAYMENT_TERMS,
  termsLabel,
  TREATMENT_SHORT,
} from '../../contacts/contactForm';
import { useEntity } from '../../entityContext';
import { SalesTotals } from '../../invoices/components/SalesLines';
import { dueDateFrom } from '../../invoices/invoiceForm';
import { useGstPreview } from '../../invoices/useGstPreview';
import { tdsSections } from '../../tax/taxApi';
import { STATE_NAMES } from '../../tax/taxLabels';
import { PurchaseLinesTable } from '../components/PurchaseLines';
import {
  billFormFrom,
  BillFormState,
  billInput,
  PURCHASE_TREATMENT_LABELS,
  purchaseGstHeader,
} from '../purchaseForm';
import { createBill, getBill, listReceives, postBill, updateBill } from '../purchasesApi';
import { BillView } from '../purchaseTypes';
import { PurchaseSetup, usePurchaseSetup } from '../usePurchaseSetup';

/** New bill or edit a draft (Zoho "New Bill": vendor, the vendor's bill number, items, totals). */
export function BillFormPage(): JSX.Element {
  const { id } = useParams();
  const { entity } = useEntity();
  const setup = usePurchaseSetup();
  const extra = useAsync(
    async () => {
      const [bill, sections, receives] = await Promise.all([
        id ? getBill(id) : Promise.resolve(null),
        tdsSections(),
        listReceives(entity.id, { status: 'posted', pageSize: 200 }),
      ]);
      return { bill, sections, receives: receives.items };
    },
    `${entity.id}|${id ?? 'new'}|bill-extra`,
  );

  const loading = (setup.loading && !setup.data) || (extra.loading && !extra.data);
  if (loading) return <Loading />;
  if (!setup.data || !extra.data) return <ErrorList errors={[...setup.errors, ...extra.errors]} />;
  const { bill } = extra.data;
  if (bill && bill.status !== 'draft')
    return (
      <ErrorList errors={[`Bill ${bill.billNo} is posted; it can only be voided or credited.`]} />
    );
  if (!setup.data.registrations.length)
    return (
      <>
        <PageHeader title="New bill" />
        <p className="notice warning">
          Add the company&apos;s GSTIN first:{' '}
          <Link to="/accounting/tax/gst">GST Registrations</Link>.
        </p>
      </>
    );
  return <BillForm key={bill?.id ?? 'new'} {...setup.data} {...extra.data} />;
}

type Props = PurchaseSetup & {
  bill: BillView | null;
  sections: Awaited<ReturnType<typeof tdsSections>>;
  receives: Awaited<ReturnType<typeof listReceives>>['items'];
};

function BillForm({
  bill,
  vendors,
  items,
  registrations,
  rates,
  accounts,
  sections,
  receives,
}: Props): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<BillFormState>(() => billFormFrom(bill, todayIso()));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const vendor = vendors.find((v) => v.id === form.vendorId);
  const registration =
    registrations.find((r) => r.id === bill?.gstRegistrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const header = purchaseGstHeader(vendor, registration.stateCode, form.reverseCharge);
  // Foreign vendors (B7): prices typed in their currency, GST worked out in rupees.
  const currency = vendor?.currency && vendor.currency !== 'INR' ? vendor.currency : null;
  const rateOk = !!currency && isRate(form.exchangeRate);
  const built = useMemo(() => {
    const b = billInput(form, !!currency);
    if (!currency) return b;
    return {
      ...b,
      preview: rateOk
        ? b.preview.map((l) => ({
            ...l,
            taxableValuePaise:
              l.taxableValuePaise === undefined
                ? undefined
                : toPaise(l.taxableValuePaise, form.exchangeRate),
          }))
        : [],
    };
  }, [form, currency, rateOk]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration.id,
    date: form.billDate,
    treatment: header.treatment,
    placeOfSupply: header.placeOfSupply,
    counterpartyGstin: vendor?.gstin,
    reverseCharge: header.reverseCharge,
    lines: built.preview,
    ready: !!vendor,
    direction: 'purchase',
  });
  const activeVendors = vendors.filter((v) => v.isActive || v.id === form.vendorId);

  const set = <K extends keyof BillFormState>(key: K, value: BillFormState[K]) =>
    setForm((f) => {
      const next = { ...f, [key]: value };
      if ((key === 'billDate' || key === 'termsDays') && !f.dueTouched)
        next.dueDate = dueDateFrom(next.billDate, next.termsDays);
      return next;
    });
  const chooseVendor = (vendorId: string) => {
    const v = vendors.find((x) => x.id === vendorId);
    setForm((f) => {
      const termsDays = v?.paymentTermsDays != null ? String(v.paymentTermsDays) : '';
      return {
        ...f,
        vendorId,
        termsDays,
        tdsSection: '',
        reverseCharge: '',
        dueDate: f.dueTouched ? f.dueDate : dueDateFrom(f.billDate, termsDays),
      };
    });
  };

  async function save(post: boolean) {
    const { input, problems } = billInput(form, !!currency);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: BillView | null = null;
    try {
      const body = { ...input, gstRegistrationId: registration.id };
      saved = bill
        ? await updateBill(bill.id, bill.version, body)
        : await createBill(entity.id, body);
      if (post) saved = await postBill(saved.id);
      navigate(`/accounting/bills/${saved.id}`);
    } catch (error) {
      if (saved && post)
        // Saved as a draft but posting was refused (e.g. three-way match): show why on the bill.
        navigate(`/accounting/bills/${saved.id}`, { state: { errors: errorMessages(error) } });
      else {
        setErrors(errorMessages(error));
        window.scrollTo?.(0, 0);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <PageHeader
        title={bill ? 'Edit draft bill' : 'New bill'}
        subtitle="Enter the bill as the vendor sent it. Posting debits the lines and credits Accounts Payable."
        actions={
          <>
            <Link
              className="button"
              to={bill ? `/accounting/bills/${bill.id}` : '/accounting/bills'}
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
            Vendor*
            <select value={form.vendorId} onChange={(e) => chooseVendor(e.target.value)}>
              <option value="">Select a vendor</option>
              {activeVendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.displayName}
                  {v.gstin ? ` · ${v.gstin}` : ''}
                </option>
              ))}
            </select>
            {vendors.length === 0 && (
              <span className="small">
                No vendors yet. <Link to="/accounting/vendors/new">Add one</Link>.
              </span>
            )}
          </label>
          <label>
            Bill#*
            <input
              value={form.billNo}
              placeholder="The vendor's invoice number"
              onChange={(e) => set('billNo', e.target.value)}
            />
          </label>
          <label>
            Bill date*
            <input
              type="date"
              value={form.billDate}
              onChange={(e) => set('billDate', e.target.value)}
            />
          </label>
          {currency && (
            <label>
              Exchange rate (₹ per 1 {currency})
              <input
                inputMode="decimal"
                className="num"
                value={form.exchangeRate}
                placeholder="Saved rate of the day"
                onChange={(e) => set('exchangeRate', e.target.value)}
              />
            </label>
          )}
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
            Order / reference#
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          <label>
            TDS
            <select value={form.tdsSection} onChange={(e) => set('tdsSection', e.target.value)}>
              <option value="">
                Vendor default{vendor?.tdsSection ? ` (${vendor.tdsSection})` : ' (none)'}
              </option>
              <option value="-">No TDS on this bill</option>
              {sections.map((s) => (
                <option key={s.section} value={s.section}>
                  {s.section} · {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reverse charge
            <select
              value={form.reverseCharge}
              onChange={(e) =>
                set('reverseCharge', e.target.value as BillFormState['reverseCharge'])
              }
            >
              <option value="">Automatic ({header.reverseCharge ? 'yes' : 'no'})</option>
              <option value="yes">Yes: we pay the GST</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>
        {vendor && (
          <p className="muted small">
            {TREATMENT_SHORT[vendor.gstTreatment]}
            {vendor.gstin && ` · GSTIN ${vendor.gstin}`} ·{' '}
            {PURCHASE_TREATMENT_LABELS[header.treatment] ?? header.treatment} · place of supply{' '}
            {header.placeOfSupply} {STATE_NAMES[header.placeOfSupply] ?? ''}{' '}
            {vendor.msmeType && (
              <Badge tone="warning">
                MSME ({MSME_LABELS[vendor.msmeType]}): pay within 45 days (s.15 MSMED Act)
              </Badge>
            )}
          </p>
        )}
      </section>

      {currency && (
        <p className="notice">
          {vendor?.displayName} deals in {currency}: type rates and discounts in {currency}. Books
          converts them to rupees at the exchange rate
          {rateOk ? ` (₹${form.exchangeRate} per ${currency})` : ''} and works out GST in rupees.
          {!rateOk &&
            ' Type the rate to see the GST preview; left blank, the saved rate of the day is used.'}
        </p>
      )}
      <PurchaseLinesTable
        rows={form.rows}
        items={items}
        rates={rates}
        accounts={accounts}
        gst={gst}
        receives={receives}
        onRows={(change) => setForm((f) => ({ ...f, rows: change(f.rows) }))}
      />

      <div className="grid two">
        <section className="card stack">
          <label>
            Notes
            <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
          <p className="muted small">
            A line tied to a purchase order or goods receipt is checked against them when the bill
            is posted (three-way match).
          </p>
        </section>
        <SalesTotals
          gst={gst}
          label="Bill totals"
          emptyText="Choose a vendor and fill a line to see the tax and total."
        >
          <label className="pair-even">
            Overall discount {currency ?? '₹'}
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
