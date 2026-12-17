import { ForeignSettlementForm } from '../../fx/components/ForeignSettlementForm';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatInr, paiseToInput, parseRupees, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listAccounts } from '../../api';
import { listContacts } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { MODE_LABELS } from '../../receivables/paymentForm';
import { PaymentMode } from '../../receivables/receivableTypes';
import { OpenBillsTable } from '../components/PayableParts';
import {
  autoAllocateBills,
  blankPaymentMade,
  openBills,
  paidThroughAccounts,
  PaymentMadeFormState,
  paymentMadeInput,
} from '../purchaseForm';
import { createPaymentMade, listBills } from '../purchasesApi';
import { Bill } from '../purchaseTypes';

/** Record a payment to a vendor (Zoho "Payments Made"): money, then the bills it settles. */
export function PaymentMadeFormPage(): JSX.Element {
  const { entity } = useEntity();
  const [search] = useSearchParams();
  const data = useAsync(async () => {
    const [vendors, accounts] = await Promise.all([
      listContacts(entity.id, { kind: 'vendor', pageSize: 500 }),
      listAccounts(entity.id),
    ]);
    return { vendors: vendors.items, accounts: paidThroughAccounts(accounts) };
  }, `${entity.id}|payment-made-setup`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return (
    <PaymentMadeForm
      {...data.data}
      vendorId={search.get('vendorId') ?? ''}
      billId={search.get('billId') ?? ''}
    />
  );
}

const spread = (bills: Bill[], amountText: string) =>
  Object.fromEntries(
    Object.entries(autoAllocateBills(bills, parseRupees(amountText) ?? 0)).map(([k, v]) => [
      k,
      paiseToInput(v),
    ]),
  );

function PaymentMadeForm({
  vendors,
  accounts,
  vendorId,
  billId,
}: {
  vendors: Awaited<ReturnType<typeof listContacts>>['items'];
  accounts: ReturnType<typeof paidThroughAccounts>;
  vendorId: string;
  billId: string;
}): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<PaymentMadeFormState>(() => ({
    ...blankPaymentMade(todayIso(), vendorId),
    paidThroughAccountId: accounts.find((a) => a.isBank)?.id ?? accounts[0]?.id ?? '',
  }));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const bills = useAsync(
    async () =>
      form.vendorId
        ? openBills((await listBills(entity.id, { vendorId: form.vendorId, pageSize: 500 })).items)
        : [],
    `${entity.id}|${form.vendorId}|open-bills`,
  );
  const open = bills.data ?? [];
  // Only bills dated on or before the payment can be paid by it.
  const eligible = open.filter((b) => b.billDate <= form.paymentDate);
  const built = useMemo(() => paymentMadeInput(form, eligible), [form, eligible]);

  const prefilled = useRef(false);
  useEffect(() => {
    if (!bills.data) return;
    const bill = bills.data.find((b) => b.id === billId);
    if (bill && !prefilled.current) {
      prefilled.current = true;
      setForm((f) => ({
        ...f,
        amount: paiseToInput(bill.balancePaise),
        allocations: { [bill.id]: paiseToInput(bill.balancePaise) },
        allocationsTouched: true,
      }));
      return;
    }
    setForm((f) =>
      f.allocationsTouched
        ? f
        : {
            ...f,
            allocations: spread(
              bills.data!.filter((b) => b.billDate <= f.paymentDate),
              f.amount,
            ),
          },
    );
  }, [bills.data, billId]);

  const setMoney = (change: Partial<PaymentMadeFormState>) =>
    setForm((f) => {
      const next = { ...f, ...change };
      if (!next.allocationsTouched)
        next.allocations = spread(
          open.filter((b) => b.billDate <= next.paymentDate),
          next.amount,
        );
      return next;
    });
  const set = <K extends keyof PaymentMadeFormState>(key: K, value: PaymentMadeFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setErrors(built.problems);
    if (!built.input) return window.scrollTo?.(0, 0);
    setBusy(true);
    try {
      const saved = await createPaymentMade(entity.id, built.input);
      navigate(`/accounting/payments-made/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }

  const vendor = vendors.find((v) => v.id === form.vendorId);
  const { summary } = built;
  const partyPicker = (
    <label>
      Vendor*
      <select
        value={form.vendorId}
        onChange={(e) =>
          setForm((f) => ({
            ...f,
            vendorId: e.target.value,
            allocations: {},
            allocationsTouched: false,
          }))
        }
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
  );
  // A party in another currency (B7) pays through the foreign settlement form.
  const chosenParty = vendors.find((c) => c.id === form.vendorId);
  if (chosenParty && chosenParty.currency && chosenParty.currency !== 'INR')
    return (
      <ForeignSettlementForm
        direction="payment"
        party={chosenParty}
        accounts={accounts}
        partyPicker={partyPicker}
      />
    );

  return (
    <form onSubmit={save}>
      <PageHeader
        title="Record payment made"
        subtitle="Posted when saved: Dr Accounts Payable (or Vendor advances), Cr the bank. Correct a mistake by voiding."
        actions={
          <>
            <Link className="button" to="/accounting/payments-made">
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save payment
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          {partyPicker}
          <label>
            Amount paid ₹*
            <input
              className="num"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setMoney({ amount: e.target.value })}
            />
          </label>
          <label>
            Bank charges ₹
            <input
              className="num"
              inputMode="decimal"
              value={form.bankCharges}
              onChange={(e) => set('bankCharges', e.target.value)}
            />
          </label>
          <label>
            Payment date*
            <input
              type="date"
              value={form.paymentDate}
              onChange={(e) => setMoney({ paymentDate: e.target.value })}
            />
          </label>
          <label>
            Mode
            <select value={form.mode} onChange={(e) => set('mode', e.target.value as PaymentMode)}>
              {Object.entries(MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Paid through*
            <select
              value={form.paidThroughAccountId}
              onChange={(e) => set('paidThroughAccountId', e.target.value)}
            >
              <option value="">Select a bank, cash or card account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reference# (UTR)
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          {form.mode === 'cheque' && (
            <label>
              Cheque#*
              <input value={form.chequeNo} onChange={(e) => set('chequeNo', e.target.value)} />
            </label>
          )}
          <label>
            Notes
            <input value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </div>
        {vendor?.tdsSection && (
          <p className="muted small">
            TDS ({vendor.tdsSection}) is deducted on the bill, so pay the bill&apos;s balance after
            TDS.
          </p>
        )}
      </section>

      <section className="card flush">
        <h3 className="pad">
          Unpaid bills{' '}
          {!form.allocationsTouched && open.length > 0 && (
            <span className="muted small">(filled oldest due first)</span>
          )}
        </h3>
        <ErrorList errors={bills.errors} />
        {!form.vendorId && <p className="muted pad">Choose a vendor to see their unpaid bills.</p>}
        {form.vendorId && bills.loading && !bills.data && <Loading />}
        {form.vendorId && bills.data && eligible.length === 0 && (
          <p className="muted pad">
            No unpaid bills dated on or before the payment: the whole amount becomes an advance.
          </p>
        )}
        {eligible.length > 0 && (
          <OpenBillsTable
            bills={eligible}
            typed={form.allocations}
            onType={(id, value) =>
              setForm((f) => ({
                ...f,
                allocations: { ...f.allocations, [id]: value },
                allocationsTouched: true,
              }))
            }
          />
        )}
        {open.length > eligible.length && (
          <p className="muted small pad">
            {open.length - eligible.length} bill(s) dated after the payment are not shown.
          </p>
        )}
      </section>

      <section className="card totals" aria-label="Payment summary">
        <dl>
          <dt>Applied to bills</dt>
          <dd>{formatInr(summary.appliedPaise)}</dd>
          <dt>Advance to vendor</dt>
          <dd>{formatInr(summary.advancePaise)}</dd>
          <dt className="grand">Leaves the bank</dt>
          <dd className="grand">{formatInr(summary.totalOutPaise)}</dd>
        </dl>
      </section>
    </form>
  );
}
