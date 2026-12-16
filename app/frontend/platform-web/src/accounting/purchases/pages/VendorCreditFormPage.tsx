import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { SalesTotals } from '../../invoices/components/SalesLines';
import { useGstPreview } from '../../invoices/useGstPreview';
import { PurchaseLinesTable } from '../components/PurchaseLines';
import {
  purchaseGstHeader,
  VENDOR_CREDIT_REASONS,
  vendorCreditFormFrom,
  VendorCreditFormState,
  vendorCreditInput,
} from '../purchaseForm';
import {
  createVendorCredit,
  getBill,
  getVendorCredit,
  postVendorCredit,
  updateVendorCredit,
} from '../purchasesApi';
import { BillView, VendorCreditReason, VendorCreditView } from '../purchaseTypes';
import { PurchaseSetup, usePurchaseSetup } from '../usePurchaseSetup';

/** New vendor credit (debit note to the vendor) or edit a draft; from a bill with ?billId=. */
export function VendorCreditFormPage(): JSX.Element {
  const { id } = useParams();
  const [search] = useSearchParams();
  const billId = search.get('billId');
  const setup = usePurchaseSetup();
  const docs = useAsync(
    async () => ({
      credit: id ? await getVendorCredit(id) : null,
      bill: !id && billId ? await getBill(billId) : null,
    }),
    `${id ?? 'new'}|${billId ?? ''}`,
  );
  if ((setup.loading && !setup.data) || (docs.loading && !docs.data)) return <Loading />;
  if (!setup.data || !docs.data) return <ErrorList errors={[...setup.errors, ...docs.errors]} />;
  if (docs.data.credit && docs.data.credit.status !== 'draft')
    return (
      <ErrorList
        errors={[`Vendor credit ${docs.data.credit.creditNo} is posted; it can only be voided.`]}
      />
    );
  return <CreditForm key={docs.data.credit?.id ?? 'new'} {...setup.data} {...docs.data} />;
}

function CreditForm({
  credit,
  bill,
  vendors,
  items,
  registrations,
  rates,
  accounts,
}: PurchaseSetup & { credit: VendorCreditView | null; bill: BillView | null }): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<VendorCreditFormState>(() =>
    vendorCreditFormFrom(credit, bill, todayIso()),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const vendor = vendors.find((v) => v.id === form.vendorId);
  const registration =
    registrations.find((r) => r.id === (credit ?? bill)?.gstRegistrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const header = purchaseGstHeader(vendor, registration?.stateCode ?? '', '');
  const built = useMemo(() => vendorCreditInput(form), [form]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration?.id ?? '',
    date: form.creditDate,
    treatment: (credit ?? bill)?.gstTreatment ?? header.treatment,
    placeOfSupply: (credit ?? bill)?.placeOfSupply ?? header.placeOfSupply,
    counterpartyGstin: vendor?.gstin,
    reverseCharge: (credit ?? bill)?.reverseCharge ?? header.reverseCharge,
    lines: built.preview,
    ready: !!vendor && !!registration,
    direction: 'purchase',
  });
  const set = <K extends keyof VendorCreditFormState>(key: K, value: VendorCreditFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(post: boolean) {
    const { input, problems } = vendorCreditInput(form);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: VendorCreditView | null = null;
    try {
      const body = { ...input, gstRegistrationId: registration?.id };
      saved = credit
        ? await updateVendorCredit(credit.id, credit.version, body)
        : await createVendorCredit(entity.id, body);
      if (post) saved = await postVendorCredit(saved.id);
      navigate(`/accounting/vendor-credits/${saved.id}`);
    } catch (error) {
      if (saved && post)
        navigate(`/accounting/vendor-credits/${saved.id}`, {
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

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <PageHeader
        title={credit ? 'Edit draft vendor credit' : 'New vendor credit'}
        subtitle="Goods returned or a price cut from a vendor. Posting reduces what we owe and reverses the input credit."
        actions={
          <>
            <Link
              className="button"
              to={
                credit
                  ? `/accounting/vendor-credits/${credit.id}`
                  : bill
                    ? `/accounting/bills/${bill.id}`
                    : '/accounting/vendor-credits'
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
            Vendor*
            <select
              value={form.vendorId}
              disabled={!!form.billId}
              onChange={(e) => set('vendorId', e.target.value)}
            >
              <option value="">Select a vendor</option>
              {vendors
                .filter((v) => v.isActive || v.id === form.vendorId)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Credit date*
            <input
              type="date"
              value={form.creditDate}
              onChange={(e) => set('creditDate', e.target.value)}
            />
          </label>
          <label>
            Reason
            <select
              value={form.reason}
              onChange={(e) => set('reason', e.target.value as VendorCreditReason)}
            >
              {Object.entries(VENDOR_CREDIT_REASONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Vendor&apos;s credit note#
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
        </div>
        {bill && (
          <p className="muted small">
            Against bill <Link to={`/accounting/bills/${bill.id}`}>{bill.billNo}</Link>: cut the
            lines down to what is credited.
          </p>
        )}
      </section>
      <PurchaseLinesTable
        rows={form.rows}
        items={items}
        rates={rates}
        accounts={accounts}
        gst={gst}
        onRows={(change) => setForm((f) => ({ ...f, rows: change(f.rows) }))}
      />
      <div className="grid two">
        <section className="card stack">
          <label>
            Notes
            <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </section>
        <SalesTotals
          gst={gst}
          label="Credit totals"
          emptyText="Choose a vendor and fill a line to see the tax and total."
        />
      </div>
    </form>
  );
}
