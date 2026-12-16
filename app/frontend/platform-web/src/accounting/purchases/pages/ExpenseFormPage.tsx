import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useEntity } from '../../entityContext';
import { useGstPreview } from '../../invoices/useGstPreview';
import {
  blankExpense,
  costAccounts,
  expenseInput,
  ExpenseFormState,
  expensePaidThroughAccounts,
  purchaseGstHeader,
} from '../purchaseForm';
import { createExpense } from '../purchasesApi';
import { PurchaseSetup, usePurchaseSetup } from '../usePurchaseSetup';

/** Record an expense (Zoho "Record Expense"): paid at once, no bill to track. */
export function ExpenseFormPage(): JSX.Element {
  const setup = usePurchaseSetup();
  if (setup.loading && !setup.data) return <Loading />;
  if (!setup.data) return <ErrorList errors={setup.errors} />;
  return <ExpenseForm {...setup.data} />;
}

function ExpenseForm({ vendors, registrations, rates, accounts }: PurchaseSetup): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<ExpenseFormState>(() => blankExpense(todayIso()));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ExpenseFormState>(key: K, value: ExpenseFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const vendor = vendors.find((v) => v.id === form.vendorId);
  const registration = registrations.find((r) => r.isPrimary) ?? registrations[0];
  const header = purchaseGstHeader(
    vendor,
    registration?.stateCode ?? '',
    form.reverseCharge ? 'yes' : '',
  );
  const built = useMemo(() => expenseInput(form), [form]);
  const gst = useGstPreview({
    entityId: entity.id,
    gstRegistrationId: registration?.id ?? '',
    date: form.expenseDate,
    treatment: header.treatment,
    placeOfSupply: header.placeOfSupply,
    counterpartyGstin: vendor?.gstin,
    reverseCharge: header.reverseCharge,
    lines: built.input?.taxCode
      ? [
          {
            taxCode: built.input.taxCode,
            taxableValuePaise: built.input.amountPaise,
            hsnSac: built.input.hsnSac,
            isService: built.input.isService,
            itcBlocked: built.input.itcBlocked,
          },
        ]
      : [],
    ready: !!registration && !!built.input?.taxCode,
    direction: 'purchase',
  });

  async function save(event: FormEvent) {
    event.preventDefault();
    setErrors(built.problems);
    if (!built.input) return;
    setBusy(true);
    try {
      const saved = await createExpense(entity.id, built.input);
      navigate(`/accounting/expenses/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  const tax = gst?.totals;
  return (
    <form onSubmit={save}>
      <PageHeader
        title="Record expense"
        subtitle="Posted when saved: Dr the expense (and input GST), Cr where it was paid from."
        actions={
          <>
            <Link className="button" to="/accounting/expenses">
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save expense
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          <label>
            Date*
            <input
              type="date"
              value={form.expenseDate}
              onChange={(e) => set('expenseDate', e.target.value)}
            />
          </label>
          <label>
            Expense account*
            <select
              value={form.expenseAccountId}
              onChange={(e) => set('expenseAccountId', e.target.value)}
            >
              <option value="">Select an account</option>
              {costAccounts(accounts).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Amount ₹* (before GST)
            <input
              className="num"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set('amount', e.target.value)}
            />
          </label>
          <label>
            Paid through*
            <select
              value={form.paidThroughAccountId}
              onChange={(e) => set('paidThroughAccountId', e.target.value)}
            >
              <option value="">Select</option>
              {expensePaidThroughAccounts(accounts).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Vendor
            <select value={form.vendorId} onChange={(e) => set('vendorId', e.target.value)}>
              <option value="">None</option>
              {vendors
                .filter((v) => v.isActive)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label>
            GST
            <select value={form.taxCode} onChange={(e) => set('taxCode', e.target.value)}>
              <option value="">No GST</option>
              {rates.map((r) => (
                <option key={r.id} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            HSN/SAC
            <input
              className="code"
              maxLength={8}
              value={form.hsnSac}
              onChange={(e) => set('hsnSac', e.target.value)}
            />
          </label>
          <label>
            Invoice / reference#
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          <label>
            Description
            <input value={form.description} onChange={(e) => set('description', e.target.value)} />
          </label>
        </div>
        {form.taxCode && (
          <div className="grid">
            <label className="inline">
              <input
                type="checkbox"
                checked={form.isService}
                onChange={(e) => set('isService', e.target.checked)}
              />
              A service (not goods)
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={form.itcBlocked}
                onChange={(e) => set('itcBlocked', e.target.checked)}
              />
              ITC blocked (s.17(5)): the GST is part of the cost
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={form.reverseCharge}
                onChange={(e) => set('reverseCharge', e.target.checked)}
              />
              Reverse charge: we pay the GST
            </label>
          </div>
        )}
        <label>
          Notes
          <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
      </section>
      {tax && (
        <section className="card totals" aria-label="Expense totals">
          <dl>
            <dt>Amount</dt>
            <dd>{formatInr(tax.taxablePaise)}</dd>
            <dt>GST</dt>
            <dd>{formatInr(tax.cgstPaise + tax.sgstPaise + tax.igstPaise + tax.cessPaise)}</dd>
            <dt className="grand">Total</dt>
            <dd className="grand">{formatInr(tax.totalPaise)}</dd>
          </dl>
        </section>
      )}
    </form>
  );
}
