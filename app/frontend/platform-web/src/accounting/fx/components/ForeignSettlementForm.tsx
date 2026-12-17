import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, parseRupees } from '../../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { listInvoices } from '../../invoices/invoicesApi';
import { createPaymentMade, listBills } from '../../purchases/purchasesApi';
import { MODE_LABELS } from '../../receivables/paymentForm';
import { createPayment } from '../../receivables/receivablesApi';
import { PaymentMode } from '../../receivables/receivableTypes';
import { Account } from '../../types';
import {
  allocateOldest,
  ForeignDoc,
  formatFc,
  impliedRate,
  settlementPreview,
  shortRate,
} from '../fxForm';

interface Party {
  id: string;
  displayName: string;
  currency: string;
}

/**
 * A payment with a customer or vendor who deals in another currency (B7): the amount in
 * their currency, the rupees the bank shows, and the documents it settles in full. Books
 * posts the realised exchange gain or loss (the difference from what the documents carried).
 */
export function ForeignSettlementForm({
  direction,
  party,
  accounts,
  partyPicker,
}: {
  direction: 'receipt' | 'payment';
  party: Party;
  accounts: Account[];
  /** The party select, rendered at the top so the user can switch back. */
  partyPicker: ReactNode;
}): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const receipt = direction === 'receipt';
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [accountId, setAccountId] = useState(
    accounts.find((a) => a.isBank)?.id ?? accounts[0]?.id ?? '',
  );
  const [fcText, setFcText] = useState('');
  const [inrText, setInrText] = useState('');
  const [chargesText, setChargesText] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const docs = useAsync(async (): Promise<ForeignDoc[]> => {
    if (receipt) {
      const list = await listInvoices(entity.id, { customerId: party.id, pageSize: 500 });
      return list.items
        .filter(
          (i) =>
            i.status === 'posted' && i.currency === party.currency && (i.fcBalancePaise ?? 0) > 0,
        )
        .map((i) => ({
          id: i.id,
          no: i.invoiceNo ?? '',
          date: i.invoiceDate,
          balancePaise: i.balancePaise,
          fcBalancePaise: i.fcBalancePaise ?? 0,
          exchangeRate: i.exchangeRate,
        }));
    }
    const list = await listBills(entity.id, { vendorId: party.id, pageSize: 500 });
    return list.items
      .filter(
        (b) =>
          b.status === 'posted' && b.currency === party.currency && (b.fcBalancePaise ?? 0) > 0,
      )
      .map((b) => ({
        id: b.id,
        no: b.billNo,
        date: b.billDate,
        balancePaise: b.balancePaise,
        fcBalancePaise: b.fcBalancePaise ?? 0,
        exchangeRate: b.exchangeRate,
      }));
  }, `${entity.id}|${party.id}|foreign-open|${direction}`);
  const open = (docs.data ?? []).filter((d) => d.date <= date);

  const fc = parseRupees(fcText);
  const inr = parseRupees(inrText);
  const charges = parseRupees(chargesText);
  // Until the user types amounts per document, they follow the foreign amount, oldest first.
  const allocations: Record<string, number> = useMemo(() => {
    if (!typed) return allocateOldest(open, fc ?? 0);
    return Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, parseRupees(v) ?? 0]));
  }, [typed, open, fc]);
  useEffect(() => setTyped(null), [party.id]);
  const preview = settlementPreview(open, allocations, inr ?? 0, direction);

  async function save(event: FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    if (!fc) problems.push(`Enter the amount in ${party.currency}`);
    if (!inr) problems.push('Enter the rupees as the bank shows them');
    if (charges === null) problems.push('Bank charges must be rupees with up to 2 decimals');
    if (!accountId)
      problems.push(
        receipt ? 'Choose the account the money went into' : 'Choose the account paid from',
      );
    if (fc && preview.allocatedMinor !== fc)
      problems.push(
        `Allocate all of it: ${formatFc(party.currency, preview.allocatedMinor)} of ${formatFc(party.currency, fc)} allocated`,
      );
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    const allocated = Object.entries(allocations).filter(([, v]) => v > 0);
    try {
      if (receipt) {
        const saved = await createPayment(entity.id, {
          customerId: party.id,
          paymentDate: date,
          mode,
          depositAccountId: accountId,
          amountPaise: inr!,
          fcAmountPaise: fc!,
          bankChargesPaise: charges || undefined,
          referenceNo: reference.trim() || undefined,
          notes: notes.trim() || undefined,
          allocations: allocated.map(([invoiceId, amountPaise]) => ({ invoiceId, amountPaise })),
        });
        navigate(`/accounting/payments-received/${saved.id}`);
      } else {
        const saved = await createPaymentMade(entity.id, {
          vendorId: party.id,
          paymentDate: date,
          mode,
          paidThroughAccountId: accountId,
          amountPaise: inr!,
          fcAmountPaise: fc!,
          bankChargesPaise: charges || undefined,
          referenceNo: reference.trim() || undefined,
          notes: notes.trim() || undefined,
          allocations: allocated.map(([billId, amountPaise]) => ({ billId, amountPaise })),
        });
        navigate(`/accounting/payments-made/${saved.id}`);
      }
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const backTo = receipt ? '/accounting/payments-received' : '/accounting/payments-made';
  return (
    <form onSubmit={save}>
      <PageHeader
        title={receipt ? 'Record payment' : 'Record payment made'}
        subtitle={`${party.displayName} deals in ${party.currency}. The payment settles their ${receipt ? 'invoices' : 'bills'} in ${party.currency}; Books posts the exchange gain or loss.`}
        actions={
          <>
            <Link className="button" to={backTo}>
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save
            </button>
          </>
        }
      />
      <ErrorList errors={[...docs.errors, ...errors]} />
      <section className="card">
        <div className="grid">
          {partyPicker}
          <label>
            Date*
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Amount in {party.currency}*
            <input
              className="num"
              inputMode="decimal"
              value={fcText}
              onChange={(e) => setFcText(e.target.value)}
            />
          </label>
          <label>
            {receipt ? 'Rupees received' : 'Rupees paid'} (as the bank shows) ₹*
            <input
              className="num"
              inputMode="decimal"
              value={inrText}
              onChange={(e) => setInrText(e.target.value)}
            />
            {fc && inr ? (
              <span className="small muted">
                ₹{impliedRate(inr, fc)} per {party.currency}
              </span>
            ) : null}
          </label>
          <label>
            Bank charges ₹
            <input
              className="num"
              inputMode="decimal"
              value={chargesText}
              onChange={(e) => setChargesText(e.target.value)}
            />
          </label>
          <label>
            {receipt ? 'Deposit to' : 'Paid from'}*
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mode
            <select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
              {Object.entries(MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reference (UTR, SWIFT)
            <input value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
        </div>
      </section>
      <section className="card flush">
        {docs.loading && !docs.data ? (
          <Loading />
        ) : !open.length ? (
          <EmptyState
            title={`No open ${receipt ? 'invoices' : 'bills'} in ${party.currency} on ${formatDate(date)}`}
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{receipt ? 'Invoice' : 'Bill'}</th>
                  <th>Date</th>
                  <th className="num">Rate</th>
                  <th className="num">Owed</th>
                  <th className="num">Carried in ₹</th>
                  <th className="num">Settle ({party.currency})</th>
                </tr>
              </thead>
              <tbody>
                {open.map((d) => (
                  <tr key={d.id}>
                    <td>{d.no}</td>
                    <td className="nowrap">{formatDate(d.date)}</td>
                    <td className="num">{shortRate(d.exchangeRate)}</td>
                    <td className="num">{formatFc(party.currency, d.fcBalancePaise)}</td>
                    <td className="num">{formatInr(d.balancePaise)}</td>
                    <td className="num">
                      <input
                        className="num"
                        inputMode="decimal"
                        aria-label={`Settle ${d.no}`}
                        value={typed ? (typed[d.id] ?? '') : paiseToInput(allocations[d.id] ?? 0)}
                        onChange={(e) =>
                          setTyped({
                            ...Object.fromEntries(
                              Object.entries(allocations).map(([k, v]) => [k, paiseToInput(v)]),
                            ),
                            [d.id]: e.target.value,
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="grid two">
        <section className="card stack">
          <label>
            Notes
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </section>
        <section className="card totals" aria-label="Exchange difference">
          <dl>
            <dt>Allocated</dt>
            <dd>{formatFc(party.currency, preview.allocatedMinor)}</dd>
            <dt>The documents carry</dt>
            <dd>{formatInr(preview.carriedPaise)}</dd>
            <dt>{receipt ? 'Received' : 'Paid'}</dt>
            <dd>{formatInr(inr ?? 0)}</dd>
            <dt>{preview.gainPaise >= 0 ? 'Exchange gain' : 'Exchange loss'}</dt>
            <dd className={preview.gainPaise >= 0 ? 'gain' : 'loss'}>
              {formatInr(Math.abs(preview.gainPaise))}
            </dd>
          </dl>
          <p className="small muted">
            Posted to Exchange gain or loss. A foreign payment must settle documents fully (no
            advance, no TDS).
          </p>
        </section>
      </div>
    </form>
  );
}
