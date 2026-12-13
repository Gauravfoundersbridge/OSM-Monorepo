import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees, todayIso } from '../../../shared/format';
import { EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { createTransfer, listBankAccounts, listTransfers } from '../bankingApi';
import { BankAccount } from '../bankingTypes';

/** Transfers between own accounts (Zoho "Transfer fund"): Contra journals. */
export function TransfersPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(async () => {
    const [transfers, accounts] = await Promise.all([
      listTransfers(entity.id),
      listBankAccounts(entity.id),
    ]);
    return { transfers, accounts };
  }, `${entity.id}|transfers`);
  const [adding, setAdding] = useState(false);
  const list = data.data?.transfers ?? [];

  return (
    <>
      <PageHeader
        title="Transfers"
        subtitle="Money moved between your own accounts: bank to bank, bank to petty cash, paying the credit card."
        actions={
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            + New transfer
          </button>
        }
      />
      <p className="small muted">
        A transfer seen on a statement is usually recorded from the statement line (Transfer tab),
        which matches both accounts at once. Record one here when it is not on a statement, e.g.
        cash taken to petty cash.
      </p>
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {data.data && !list.length && <EmptyState title="No transfers yet" />}
      {list.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Journal</th>
                <th>Description</th>
                <th>Reference</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.journalId} className={t.status === 'reversed' ? 'inactive' : ''}>
                  <td>{formatDate(t.date)}</td>
                  <td>
                    <Link to={`/accounting/journals/${t.journalId}`}>{t.journalNo}</Link>
                  </td>
                  <td>{t.narration}</td>
                  <td className="small">{t.referenceNo ?? ''}</td>
                  <td className="num">{formatInr(t.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {adding && data.data && (
        <TransferForm
          accounts={data.data.accounts.filter((a) => a.isActive)}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function TransferForm({
  accounts,
  onClose,
  onSaved,
}: {
  accounts: BankAccount[];
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [from, setFrom] = useState(accounts[0]?.id ?? '');
  const [to, setTo] = useState(accounts[1]?.id ?? '');
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(amount);
    const problems: string[] = [];
    if (!from || !to) problems.push('Choose both accounts');
    if (from && from === to) problems.push('Choose two different accounts');
    if (!paise) problems.push('Enter the amount');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await createTransfer(entity.id, {
        fromBankAccountId: from,
        toBankAccountId: to,
        date,
        amountPaise: paise!,
        referenceNo: reference.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal title="New transfer" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorList errors={errors} />
        {accounts.length < 2 && (
          <p className="notice warning">Add a second account under Banking first.</p>
        )}
        <div className="grid">
          <label>
            From
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            To
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Amount (₹)
            <input
              className="num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
        </div>
        <label>
          Reference (UTR, slip no.)
          <input value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label>
          Notes
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div>
          <button type="submit" className="primary" disabled={busy}>
            Record transfer
          </button>
        </div>
      </form>
    </Modal>
  );
}
