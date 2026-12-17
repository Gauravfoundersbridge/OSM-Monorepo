import { ForeignSettlementForm } from '../../fx/components/ForeignSettlementForm';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatInr, paiseToInput, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listAccounts } from '../../api';
import { listContacts } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { listInvoices } from '../../invoices/invoicesApi';
import { Invoice } from '../../invoices/invoiceTypes';
import { OpenInvoicesTable } from '../components/ReceivableParts';
import {
  autoAllocate,
  blankPayment,
  creditOf,
  MODE_LABELS,
  moneyAccounts,
  openInvoices,
  PaymentFormState,
  paymentInput,
} from '../paymentForm';
import { createPayment, customerCredits } from '../receivablesApi';
import { PaymentMode } from '../receivableTypes';

/** Record a payment (Zoho "Record Payment"): customer, money, then the invoices it settles. */
export function PaymentFormPage(): JSX.Element {
  const { entity } = useEntity();
  const [search] = useSearchParams();
  const data = useAsync(async () => {
    const [customers, accounts] = await Promise.all([
      listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
      listAccounts(entity.id),
    ]);
    return { customers: customers.items, accounts: moneyAccounts(accounts) };
  }, `${entity.id}|payment-setup`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return (
    <PaymentForm
      {...data.data}
      customerId={search.get('customerId') ?? ''}
      invoiceId={search.get('invoiceId') ?? ''}
    />
  );
}

type Setup = {
  customers: Awaited<ReturnType<typeof listContacts>>['items'];
  accounts: ReturnType<typeof moneyAccounts>;
  customerId: string;
  invoiceId: string;
};

function PaymentForm({ customers, accounts, customerId, invoiceId }: Setup): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [form, setForm] = useState<PaymentFormState>(() => ({
    ...blankPayment(todayIso(), customerId),
    depositAccountId: accounts.find((a) => a.isBank)?.id ?? accounts[0]?.id ?? '',
  }));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const invoices = useAsync(async () => {
    if (!form.customerId) return { open: [] as Invoice[], creditPaise: 0 };
    const [list, credits] = await Promise.all([
      listInvoices(entity.id, { customerId: form.customerId, pageSize: 500 }),
      customerCredits(entity.id, form.customerId),
    ]);
    return { open: openInvoices(list.items), creditPaise: credits.totalPaise };
  }, `${entity.id}|${form.customerId}|open`);
  const open = invoices.data?.open ?? [];
  // Only invoices dated on or before the payment can be paid by it.
  const eligible = open.filter((i) => i.invoiceDate <= form.paymentDate);
  const later = open.length - eligible.length;
  const built = useMemo(() => paymentInput(form, eligible), [form, eligible]);

  // When a customer's invoices arrive: from an invoice's "Record payment", start with its
  // balance on that invoice; otherwise spread any amount already typed, oldest first.
  const prefilled = useRef(false);
  useEffect(() => {
    if (!invoices.data) return;
    const inv = invoices.data.open.find((i) => i.id === invoiceId);
    if (inv && !prefilled.current) {
      prefilled.current = true;
      setForm((f) => ({
        ...f,
        amount: paiseToInput(inv.balancePaise),
        allocations: { [inv.id]: paiseToInput(inv.balancePaise) },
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
              invoices.data!.open.filter((i) => i.invoiceDate <= f.paymentDate),
              creditOf(f),
            ),
          },
    );
  }, [invoices.data, invoiceId]);

  /** Changes a money field; while the user has not typed allocations, they follow the money. */
  const setMoney = (change: Partial<PaymentFormState>) =>
    setForm((f) => {
      const next = { ...f, ...change };
      if (!next.allocationsTouched)
        next.allocations = spread(
          open.filter((i) => i.invoiceDate <= next.paymentDate),
          creditOf(next),
        );
      return next;
    });
  const set = <K extends keyof PaymentFormState>(key: K, value: PaymentFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setErrors(built.problems);
    if (!built.input) return window.scrollTo?.(0, 0);
    setBusy(true);
    try {
      const saved = await createPayment(entity.id, built.input);
      navigate(`/accounting/payments-received/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }

  const customer = customers.find((c) => c.id === form.customerId);
  const { summary } = built;
  const partyPicker = (
    <label>
      Customer*
      <select
        value={form.customerId}
        onChange={(e) =>
          setForm((f) => ({
            ...f,
            customerId: e.target.value,
            allocations: {},
            allocationsTouched: false,
          }))
        }
      >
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
  );
  // A party in another currency (B7) pays through the foreign settlement form.
  const chosenParty = customers.find((c) => c.id === form.customerId);
  if (chosenParty && chosenParty.currency && chosenParty.currency !== 'INR')
    return (
      <ForeignSettlementForm
        direction="receipt"
        party={chosenParty}
        accounts={accounts}
        partyPicker={partyPicker}
      />
    );

  return (
    <form onSubmit={save}>
      <PageHeader
        title="Record payment"
        subtitle="Posted when saved. Correct a mistake by voiding the payment."
        actions={
          <>
            <Link className="button" to="/accounting/payments-received">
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
            Amount received ₹*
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
            TDS deducted by customer ₹
            <input
              className="num"
              inputMode="decimal"
              value={form.tds}
              onChange={(e) => setMoney({ tds: e.target.value })}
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
            Deposit to*
            <select
              value={form.depositAccountId}
              onChange={(e) => set('depositAccountId', e.target.value)}
            >
              <option value="">Select a bank or cash account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reference (UTR, UPI id…)
            <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
          </label>
          {form.mode === 'cheque' && (
            <>
              <label>
                Cheque number*
                <input value={form.chequeNo} onChange={(e) => set('chequeNo', e.target.value)} />
              </label>
              <label>
                Cheque date
                <input
                  type="date"
                  value={form.chequeDate}
                  onChange={(e) => set('chequeDate', e.target.value)}
                />
              </label>
            </>
          )}
        </div>
        {customer && invoices.data && invoices.data.creditPaise > 0 && (
          <p className="notice">
            {customer.displayName} already has {formatInr(invoices.data.creditPaise)} of unused
            advances or credit notes; apply them from that payment or credit note.
          </p>
        )}
      </section>

      <section className="card flush">
        <div className="pad section-head">
          <h3>Unpaid invoices</h3>
          {eligible.length > 0 && (
            <>
              <button
                type="button"
                className="link"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    allocationsTouched: false,
                    allocations: spread(eligible, creditOf(f)),
                  }))
                }
              >
                Fill oldest first
              </button>
              <button
                type="button"
                className="link"
                onClick={() =>
                  setForm((f) => ({ ...f, allocations: {}, allocationsTouched: true }))
                }
              >
                Clear
              </button>
            </>
          )}
        </div>
        <ErrorList errors={invoices.errors} />
        {!form.customerId && <p className="muted pad">Choose a customer to see their invoices.</p>}
        {form.customerId && invoices.data && eligible.length === 0 && (
          <p className="muted pad">
            No unpaid invoices on or before this date: all of it is an advance.
          </p>
        )}
        {eligible.length > 0 && (
          <OpenInvoicesTable
            invoices={eligible}
            typed={form.allocations}
            onType={(id, value) =>
              setForm((f) => ({
                ...f,
                allocationsTouched: true,
                allocations: { ...f.allocations, [id]: value },
              }))
            }
          />
        )}
        {later > 0 && (
          <p className="muted small pad">
            {later} invoice{later > 1 ? 's are' : ' is'} dated after this payment; apply the advance
            to {later > 1 ? 'them' : 'it'} later.
          </p>
        )}
      </section>

      <div className="grid two">
        <section className="card stack">
          <label>
            Notes
            <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </section>
        <section className="card totals" aria-label="Payment summary">
          <dl>
            <dt>Amount received</dt>
            <dd>{formatInr(creditOfAmount(form))}</dd>
            {summary.creditPaise !== creditOfAmount(form) && (
              <>
                <dt>TDS (counts as paid)</dt>
                <dd>{formatInr(summary.creditPaise - creditOfAmount(form))}</dd>
              </>
            )}
            <dt>Applied to invoices</dt>
            <dd>{formatInr(summary.appliedPaise)}</dd>
            <dt className="grand">Advance (excess)</dt>
            <dd className="grand">{formatInr(summary.excessPaise)}</dd>
            <dt>Into the bank</dt>
            <dd>{formatInr(summary.depositPaise)}</dd>
          </dl>
        </section>
      </div>
    </form>
  );
}

/** Oldest-first amounts as rupees text per invoice. */
function spread(invoices: Invoice[], amountPaise: number): Record<string, string> {
  return Object.fromEntries(
    Object.entries(autoAllocate(invoices, amountPaise)).map(([k, v]) => [k, paiseToInput(v)]),
  );
}

/** The amount received alone (no TDS). */
function creditOfAmount(form: PaymentFormState): number {
  return creditOf({ ...form, tds: '' });
}
