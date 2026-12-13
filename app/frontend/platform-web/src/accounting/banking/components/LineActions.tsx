import { useEffect, useMemo, useState } from 'react';
import { formatDate, formatInr, paiseToInput, parseRupees } from '../../../shared/format';
import { ErrorList, Loading } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { AccountSelect } from '../../components/AccountSelect';
import { useEntity } from '../../entityContext';
import { listInvoices } from '../../invoices/invoicesApi';
import { openBills } from '../../purchases/purchaseForm';
import { listBills } from '../../purchases/purchasesApi';
import { openInvoices } from '../../receivables/paymentForm';
import { listEntries, listLoans, listTransactions } from '../bankingApi';
import {
  addDays,
  allocateOldestFirst,
  blankSplit,
  buildCategorise,
  lineAmount,
  moneyIn,
  OpenDoc,
  splitLeft,
  SplitRow,
} from '../bankingForm';
import { Allocation, BankAccount, BankTransaction, CategoriseInput } from '../bankingTypes';
import { BankingSetup } from '../useBankingSetup';

/**
 * Money in from a customer (payment received) or out to a vendor (payment made), set against
 * their open invoices or bills, oldest due first; anything left is an advance.
 */
export function PartyPaymentForm({
  line,
  setup,
  busy,
  onSubmit,
}: {
  line: BankTransaction;
  setup: BankingSetup;
  busy: boolean;
  onSubmit: (input: {
    contactId: string;
    allocations: Allocation[];
    bankChargesPaise: number;
    tdsPaise: number;
  }) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const isIn = moneyIn(line);
  const guess = line.suggestions.find((s) => s.kind === (isIn ? 'invoice' : 'bill'))?.contactId;
  const [contactId, setContactId] = useState(guess ?? '');
  const [charges, setCharges] = useState('');
  const [tds, setTds] = useState('');
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const chargesPaise = parseRupees(charges) ?? 0;
  const tdsPaise = isIn ? (parseRupees(tds) ?? 0) : 0;
  // Money in: the customer paid the bank amount plus what the bank kept and the TDS withheld.
  const toApply = isIn
    ? line.creditPaise + chargesPaise + tdsPaise
    : line.debitPaise - chargesPaise;

  const docs = useAsync<OpenDoc[]>(async () => {
    if (!contactId) return [];
    if (isIn) {
      const page = await listInvoices(entity.id, { customerId: contactId, pageSize: 500 });
      return openInvoices(page.items).map((i) => ({
        id: i.id,
        number: i.invoiceNo ?? 'Draft',
        date: i.invoiceDate,
        dueDate: i.dueDate,
        balancePaise: i.balancePaise,
      }));
    }
    const page = await listBills(entity.id, { vendorId: contactId, pageSize: 500 });
    return openBills(page.items).map((b) => ({
      id: b.id,
      number: b.billNo,
      date: b.billDate,
      dueDate: b.dueDate,
      balancePaise: b.balancePaise,
    }));
  }, `${contactId}|${isIn}`);

  // Fill oldest due first whenever the documents or the amount change.
  useEffect(() => {
    const auto = allocateOldestFirst(docs.data ?? [], toApply);
    setAlloc(Object.fromEntries(Object.entries(auto).map(([k, v]) => [k, paiseToInput(v)])));
  }, [docs.data, toApply]);

  const allocations = Object.entries(alloc)
    .map(([documentId, text]) => ({ documentId, amountPaise: parseRupees(text) ?? 0 }))
    .filter((a) => a.amountPaise > 0);
  const applied = allocations.reduce((s, a) => s + a.amountPaise, 0);
  const advance = toApply - applied;
  const people = isIn ? setup.customers : setup.vendors;
  const problems: string[] = [];
  if (Object.values(alloc).some((t) => parseRupees(t) === null))
    problems.push('Amounts must be in rupees');
  if (advance < 0) problems.push('More is set against documents than the payment');
  if (toApply <= 0) problems.push('Bank charges cannot be the whole amount');

  return (
    <div className="stack">
      <div className="grid">
        <label>
          {isIn ? 'Customer' : 'Vendor'}
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">Choose…</option>
            {people.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bank charges (₹)
          <input
            className="num"
            inputMode="decimal"
            value={charges}
            onChange={(e) => setCharges(e.target.value)}
          />
          <span className="small muted">
            {isIn ? 'Kept by the bank from what the customer sent' : 'Included in this debit'}
          </span>
        </label>
        {isIn && (
          <label>
            TDS deducted by the customer (₹)
            <input
              className="num"
              inputMode="decimal"
              value={tds}
              onChange={(e) => setTds(e.target.value)}
            />
          </label>
        )}
      </div>
      {contactId && (
        <>
          <p className="small">
            {isIn ? 'Payment received' : 'Payment made'}: <strong>{formatInr(toApply)}</strong>
          </p>
          {docs.loading && !docs.data && <Loading />}
          <ErrorList errors={docs.errors} />
          {docs.data && !docs.data.length && (
            <p className="muted">
              No unpaid {isIn ? 'invoices' : 'bills'}: all of it will be an advance.
            </p>
          )}
          {!!docs.data?.length && (
            <table className="alloc">
              <thead>
                <tr>
                  <th>{isIn ? 'Invoice' : 'Bill'}</th>
                  <th>Date</th>
                  <th>Due</th>
                  <th className="num">Balance</th>
                  <th className="num">Set against</th>
                </tr>
              </thead>
              <tbody>
                {docs.data.map((d) => (
                  <tr key={d.id}>
                    <td>{d.number}</td>
                    <td>{formatDate(d.date)}</td>
                    <td>{formatDate(d.dueDate)}</td>
                    <td className="num">{formatInr(d.balancePaise)}</td>
                    <td className="num">
                      <input
                        className="num"
                        aria-label={`Amount for ${d.number}`}
                        value={alloc[d.id] ?? ''}
                        onChange={(e) => setAlloc((a) => ({ ...a, [d.id]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small">
            Set against {isIn ? 'invoices' : 'bills'}: {formatInr(applied)}
            {advance > 0 && (
              <>
                {' '}
                · left as {isIn ? 'customer' : 'vendor'} advance:{' '}
                <strong>{formatInr(advance)}</strong>
              </>
            )}
          </p>
        </>
      )}
      <ErrorList errors={contactId ? problems : []} />
      <div>
        <button
          type="button"
          className="primary"
          disabled={busy || !contactId || problems.length > 0}
          onClick={() =>
            onSubmit({ contactId, allocations, bankChargesPaise: chargesPaise, tdsPaise })
          }
        >
          Record {isIn ? 'payment received' : 'payment made'}
        </button>
      </div>
    </div>
  );
}

/** Categorise to one or more accounts; GST on money out becomes an expense with input tax. */
export function CategoriseForm({
  line,
  setup,
  busy,
  onSubmit,
}: {
  line: BankTransaction;
  setup: BankingSetup;
  busy: boolean;
  onSubmit: (input: CategoriseInput) => void;
}): JSX.Element {
  const isIn = moneyIn(line);
  const amount = lineAmount(line);
  const bank = setup.bankAccounts.find((b) => b.id === line.bankAccountId);
  const [rows, setRows] = useState<SplitRow[]>([blankSplit(amount)]);
  const [contactId, setContactId] = useState('');
  const [notes, setNotes] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const left = splitLeft(rows, amount);
  const setRow = (i: number, change: Partial<SplitRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const hasGst = rows.some((r) => r.taxCode);

  function submit() {
    const built = buildCategorise(rows, amount, isIn, contactId, notes);
    setProblems(built.problems);
    if (built.input) onSubmit(built.input);
  }

  return (
    <div className="stack">
      <table className="lines">
        <thead>
          <tr>
            <th>Account</th>
            <th>Description</th>
            {!isIn && <th>GST included</th>}
            <th className="num">Amount (₹)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <AccountSelect
                  label={`Account for line ${i + 1}`}
                  accounts={setup.accounts}
                  types={setup.types}
                  value={r.accountId}
                  exclude={bank?.accountId}
                  onChange={(v) => setRow(i, { accountId: v })}
                />
              </td>
              <td>
                <input
                  aria-label={`Description for line ${i + 1}`}
                  value={r.description}
                  onChange={(e) => setRow(i, { description: e.target.value })}
                />
              </td>
              {!isIn && (
                <td>
                  <select
                    aria-label={`GST for line ${i + 1}`}
                    value={r.taxCode}
                    onChange={(e) => setRow(i, { taxCode: e.target.value })}
                  >
                    <option value="">No GST</option>
                    {setup.rates.map((t) => (
                      <option key={t.id} value={t.code}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  {r.taxCode && (
                    <label className="inline small">
                      <input
                        type="checkbox"
                        checked={r.itcBlocked}
                        onChange={(e) => setRow(i, { itcBlocked: e.target.checked })}
                      />
                      ITC blocked
                    </label>
                  )}
                </td>
              )}
              <td className="num">
                <input
                  className="num"
                  aria-label={`Amount for line ${i + 1}`}
                  value={r.amount}
                  onChange={(e) => setRow(i, { amount: e.target.value })}
                />
              </td>
              <td>
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove line ${i + 1}`}
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="section-head">
        <button
          type="button"
          className="link"
          onClick={() => setRows((rs) => [...rs, blankSplit(Math.max(0, splitLeft(rs, amount)))])}
        >
          + Split into another account
        </button>
        <span className={left === 0 ? 'ok small' : 'off small'}>
          {left === 0 ? 'Adds up to the bank line' : `Left to allocate: ${formatInr(left)}`}
        </span>
      </div>
      <div className="grid">
        <label>
          {hasGst ? 'Vendor (needed to claim the GST)' : 'Contact (optional)'}
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">None</option>
            {(isIn ? setup.contacts : setup.vendors).map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Notes
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      {hasGst && (
        <p className="small muted">
          A line with GST is recorded as an expense: the amount before GST to the account, the GST
          as input credit when the vendor is GST-registered (bank charges: choose the bank as the
          vendor).
        </p>
      )}
      <ErrorList errors={problems} />
      <div>
        <button type="button" className="primary" disabled={busy} onClick={submit}>
          Categorise
        </button>
      </div>
    </div>
  );
}

/** Between two own accounts; the same money's line in the other account can be matched too. */
export function TransferForm({
  line,
  account,
  setup,
  busy,
  onSubmit,
}: {
  line: BankTransaction;
  account: BankAccount;
  setup: BankingSetup;
  busy: boolean;
  onSubmit: (input: { toBankAccountId: string; counterpartTransactionId?: string }) => void;
}): JSX.Element {
  const isIn = moneyIn(line);
  const others = setup.bankAccounts.filter((b) => b.id !== account.id && b.isActive);
  const [otherId, setOtherId] = useState(others[0]?.id ?? '');
  const [counterpart, setCounterpart] = useState('');
  const candidates = useAsync(async () => {
    if (!otherId) return [];
    const page = await listTransactions(otherId, { status: 'uncategorised', pageSize: 500 });
    // The same money the other way: money out here is money in there.
    return page.items.filter((t) =>
      isIn ? t.debitPaise === line.creditPaise : t.creditPaise === line.debitPaise,
    );
  }, `${otherId}|${line.id}`);
  useEffect(() => setCounterpart(candidates.data?.[0]?.id ?? ''), [candidates.data]);

  if (!others.length) return <p className="muted">Add the other account under Banking first.</p>;
  return (
    <div className="stack">
      <label>
        {isIn ? 'Came from' : 'Went to'}
        <select value={otherId} onChange={(e) => setOtherId(e.target.value)}>
          {others.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {candidates.loading && !candidates.data && <Loading />}
      {candidates.data && (
        <fieldset>
          <legend>The same money in the other account&apos;s statement</legend>
          {candidates.data.map((t) => (
            <label key={t.id} className="inline">
              <input
                type="radio"
                name="counterpart"
                checked={counterpart === t.id}
                onChange={() => setCounterpart(t.id)}
              />
              {formatDate(t.txnDate)} · {t.narration} · {formatInr(lineAmount(t))}
            </label>
          ))}
          <label className="inline">
            <input
              type="radio"
              name="counterpart"
              checked={counterpart === ''}
              onChange={() => setCounterpart('')}
            />
            Not imported yet (it will be suggested when it is)
          </label>
        </fieldset>
      )}
      <div>
        <button
          type="button"
          className="primary"
          disabled={busy || !otherId}
          onClick={() =>
            onSubmit({
              toBankAccountId: otherId,
              counterpartTransactionId: counterpart || undefined,
            })
          }
        >
          Record transfer
        </button>
      </div>
    </div>
  );
}

/** An EMI: split into principal and interest by the loan's schedule. */
export function LoanEmiForm({
  line,
  busy,
  onSubmit,
}: {
  line: BankTransaction;
  busy: boolean;
  onSubmit: (input: { loanId: string; installmentNo?: number }) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const loans = useAsync(
    async () => (await listLoans(entity.id)).filter((l) => l.status === 'active'),
    `${entity.id}|loans`,
  );
  const suggested = line.suggestions.find((s) => s.kind === 'loan_emi')?.loanId;
  const [loanId, setLoanId] = useState(suggested ?? '');
  const loan = loans.data?.find((l) => l.id === (loanId || loans.data?.[0]?.id));
  const next = loan?.nextDue;
  if (loans.loading && !loans.data) return <Loading />;
  if (!loans.data?.length)
    return <p className="muted">No active loans. Add the loan under Banking → Loans and EMIs.</p>;
  return (
    <div className="stack">
      <label>
        Loan
        <select value={loan?.id ?? ''} onChange={(e) => setLoanId(e.target.value)}>
          {loans.data.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} (EMI {formatInr(l.emiPaise)})
            </option>
          ))}
        </select>
      </label>
      {next ? (
        <p>
          EMI {next.installmentNo}, due {formatDate(next.dueDate)}: principal{' '}
          <strong>{formatInr(next.principalPaise)}</strong> + interest{' '}
          <strong>{formatInr(next.interestPaise)}</strong> = {formatInr(next.emiPaise)}
          {next.emiPaise !== line.debitPaise && (
            <span className="off"> — the bank line is {formatInr(line.debitPaise)}</span>
          )}
        </p>
      ) : (
        <p className="muted">Every EMI of this loan is paid.</p>
      )}
      <div>
        <button
          type="button"
          className="primary"
          disabled={busy || !loan || !next}
          onClick={() => onSubmit({ loanId: loan!.id })}
        >
          Record EMI
        </button>
      </div>
    </div>
  );
}

/** Book entries on this account the bank has not shown yet; the ticked ones must add up. */
export function MatchEntriesForm({
  line,
  account,
  busy,
  onSubmit,
}: {
  line: BankTransaction;
  account: BankAccount;
  busy: boolean;
  onSubmit: (journalLineIds: string[]) => void;
}): JSX.Element {
  const [search, setSearch] = useState('');
  const entries = useAsync(
    () => listEntries(account.id, { to: addDays(line.txnDate, 31), search: search || undefined }),
    `${account.id}|${line.id}|${search}`,
  );
  const sign = moneyIn(line) ? 1 : -1;
  const list = useMemo(
    () => (entries.data ?? []).filter((e) => Math.sign(e.amountPaise) === sign),
    [entries.data, sign],
  );
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const total = list
    .filter((e) => picked.has(e.journalLineId))
    .reduce((s, e) => s + Math.abs(e.amountPaise), 0);
  const amount = lineAmount(line);
  return (
    <div className="stack">
      <label>
        Search
        <input
          type="search"
          placeholder="Journal number, reference or narration"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {entries.loading && !entries.data && <Loading />}
      <ErrorList errors={entries.errors} />
      {entries.data && !list.length && (
        <p className="muted">
          No book entries on this account waiting for the bank. Record it with another tab.
        </p>
      )}
      {list.length > 0 && (
        <table>
          <thead>
            <tr>
              <th />
              <th>Date</th>
              <th>Entry</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.journalLineId}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Pick ${e.journalNo ?? e.label}`}
                    checked={picked.has(e.journalLineId)}
                    onChange={(ev) =>
                      setPicked((p) => {
                        const n = new Set(p);
                        if (ev.target.checked) n.add(e.journalLineId);
                        else n.delete(e.journalLineId);
                        return n;
                      })
                    }
                  />
                </td>
                <td>{formatDate(e.date)}</td>
                <td>
                  {e.journalNo} <span className="small muted">{e.label}</span>
                </td>
                <td className="num">{formatInr(Math.abs(e.amountPaise))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className={total === amount ? 'ok small' : 'small'}>
        Picked {formatInr(total)} of {formatInr(amount)}
      </p>
      <div>
        <button
          type="button"
          className="primary"
          disabled={busy || total !== amount}
          onClick={() => onSubmit([...picked])}
        >
          Match
        </button>
      </div>
    </div>
  );
}
