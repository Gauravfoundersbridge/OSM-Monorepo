import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { TREATMENT_SHORT } from '../../contacts/contactForm';
import { useEntity } from '../../entityContext';
import { SalesTotals } from '../../invoices/components/SalesLines';
import { useGstPreview } from '../../invoices/useGstPreview';
import { STATE_NAMES } from '../../tax/taxLabels';
import { PurchaseLinesTable } from '../components/PurchaseLines';
import {
  poFormFrom,
  PoFormState,
  poInput,
  PURCHASE_TREATMENT_LABELS,
  purchaseGstHeader,
} from '../purchaseForm';
import {
  createPurchaseOrder,
  getPurchaseOrder,
  purchaseOrderAction,
  updatePurchaseOrder,
} from '../purchasesApi';
import { PurchaseOrderView } from '../purchaseTypes';
import { PurchaseSetup, usePurchaseSetup } from '../usePurchaseSetup';

/** New purchase order or edit a draft (Zoho "New Purchase Order"). */
export function PurchaseOrderFormPage(): JSX.Element {
  const { id } = useParams();
  const setup = usePurchaseSetup();
  const po = useAsync(async () => (id ? getPurchaseOrder(id) : null), id ?? 'new');
  if ((setup.loading && !setup.data) || (po.loading && !po.data)) return <Loading />;
  if (!setup.data || po.errors.length)
    return <ErrorList errors={[...setup.errors, ...po.errors]} />;
  if (po.data && !po.data.actions.includes('edit'))
    return (
      <ErrorList
        errors={[`Purchase order ${po.data.poNo} is issued; it can no longer be edited.`]}
      />
    );
  if (!setup.data.registrations.length)
    return (
      <>
        <PageHeader title="New purchase order" />
        <p className="notice warning">
          Add the company&apos;s GSTIN first:{' '}
          <Link to="/accounting/tax/gst">GST Registrations</Link>.
        </p>
      </>
    );
  return <PoForm key={po.data?.id ?? 'new'} po={po.data} {...setup.data} />;
}

function PoForm({
  po,
  vendors,
  items,
  registrations,
  rates,
  accounts,
}: PurchaseSetup & { po: PurchaseOrderView | null }): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<PoFormState>(() => poFormFrom(po, todayIso()));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const vendor = vendors.find((v) => v.id === form.vendorId);
  const registration =
    registrations.find((r) => r.id === po?.gstRegistrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const header = purchaseGstHeader(vendor, registration.stateCode, form.reverseCharge);
  const built = useMemo(() => poInput(form), [form]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration.id,
    date: form.poDate,
    treatment: header.treatment,
    placeOfSupply: header.placeOfSupply,
    counterpartyGstin: vendor?.gstin,
    reverseCharge: header.reverseCharge,
    lines: built.preview,
    ready: !!vendor,
    direction: 'purchase',
  });
  const set = <K extends keyof PoFormState>(key: K, value: PoFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(issue: boolean) {
    const { input, problems } = poInput(form);
    setErrors(problems);
    if (!input) return window.scrollTo?.(0, 0);
    setBusy(true);
    let saved: PurchaseOrderView | null = null;
    try {
      const body = { ...input, gstRegistrationId: registration.id };
      saved = po
        ? await updatePurchaseOrder(po.id, po.version, body)
        : await createPurchaseOrder(entity.id, body);
      if (issue) saved = await purchaseOrderAction(saved.id, 'issue');
      navigate(`/accounting/purchase-orders/${saved.id}`);
    } catch (error) {
      if (saved && issue)
        navigate(`/accounting/purchase-orders/${saved.id}`, {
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
        title={po ? 'Edit draft purchase order' : 'New purchase order'}
        subtitle="An order to a vendor. It writes no journal: goods received and the bill do."
        actions={
          <>
            <Link
              className="button"
              to={po ? `/accounting/purchase-orders/${po.id}` : '/accounting/purchase-orders'}
            >
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              Save as Draft
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>
              Save and Issue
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
              onChange={(e) =>
                setForm((f) => ({ ...f, vendorId: e.target.value, reverseCharge: '' }))
              }
            >
              <option value="">Select a vendor</option>
              {vendors
                .filter((v) => v.isActive || v.id === form.vendorId)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName}
                    {v.gstin ? ` · ${v.gstin}` : ''}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Order date*
            <input
              type="date"
              value={form.poDate}
              onChange={(e) => set('poDate', e.target.value)}
            />
          </label>
          <label>
            Expected delivery
            <input
              type="date"
              value={form.expectedDate}
              onChange={(e) => set('expectedDate', e.target.value)}
            />
          </label>
          <label>
            Reference#
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          <label>
            Reverse charge
            <select
              value={form.reverseCharge}
              onChange={(e) => set('reverseCharge', e.target.value as PoFormState['reverseCharge'])}
            >
              <option value="">Automatic ({header.reverseCharge ? 'yes' : 'no'})</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>
        {vendor && (
          <p className="muted small">
            {TREATMENT_SHORT[vendor.gstTreatment]}
            {vendor.gstin && ` · GSTIN ${vendor.gstin}`} ·{' '}
            {PURCHASE_TREATMENT_LABELS[header.treatment] ?? header.treatment} · place of supply{' '}
            {header.placeOfSupply} {STATE_NAMES[header.placeOfSupply] ?? ''}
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
            Terms and conditions
            <textarea rows={2} value={form.terms} onChange={(e) => set('terms', e.target.value)} />
          </label>
          <label>
            Notes
            <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </section>
        <SalesTotals
          gst={gst}
          label="Order totals"
          emptyText="Choose a vendor and fill a line to see the tax and total."
        >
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
