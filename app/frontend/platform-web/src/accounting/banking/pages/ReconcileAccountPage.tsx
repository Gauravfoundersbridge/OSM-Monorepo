import { FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { getBankAccount, listReconciliations, startReconciliation } from '../bankingApi';
import { addDays, parseSignedRupees } from '../bankingForm';
import { BankAccount, Reconciliation } from '../bankingTypes';

/** An account's reconciliations, and starting the next one from a statement. */
export function ReconcileAccountPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(async () => {
    const [account, list] = await Promise.all([getBankAccount(id), listReconciliations(id)]);
    return { account, list };
  }, `reconcile|${id}`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return <Reconcile account={data.data.account} list={data.data.list} />;
}

const STATUS: Record<
  Reconciliation['status'],
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  draft: { label: 'In progress', tone: 'warning' },
  completed: { label: 'Completed', tone: 'success' },
  undone: { label: 'Undone', tone: 'neutral' },
};

function Reconcile({
  account,
  list,
}: {
  account: BankAccount;
  list: Reconciliation[];
}): JSX.Element {
  const navigate = useNavigate();
  const draft = list.find((r) => r.status === 'draft');
  const last = list.find((r) => r.status === 'completed');
  const card = account.type === 'credit_card';
  const [periodEnd, setPeriodEnd] = useState(account.bankBalanceDate ?? '');
  const [closing, setClosing] = useState(
    account.bankBalancePaise === null ? '' : paiseToInput(account.bankBalancePaise),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function start(event: FormEvent) {
    event.preventDefault();
    const amount = parseSignedRupees(closing);
    const problems: string[] = [];
    if (!periodEnd) problems.push('Give the statement date');
    if (amount === null || !closing.trim())
      problems.push('Enter the closing balance on the statement');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      const recon = await startReconciliation(account.id, {
        periodEnd,
        statementClosingPaise: amount!,
      });
      navigate(`/accounting/bank-reconciliations/${recon.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`Reconcile — ${account.name}`}
        subtitle="Prove the books agree with the bank: for a statement date, the entries the bank shows must add up to its closing balance."
        actions={
          <Link className="button" to={`/accounting/banking/${account.id}`}>
            Back to the account
          </Link>
        }
      />
      {draft ? (
        <p className="notice">
          A reconciliation to {formatDate(draft.periodEnd)} is in progress.{' '}
          <Link to={`/accounting/bank-reconciliations/${draft.id}`}>Continue it →</Link>
        </p>
      ) : (
        <form className="card stack" onSubmit={start}>
          <h3>Start a reconciliation</h3>
          <p className="small muted">
            From {last ? formatDate(addDays(last.periodEnd, 1)) : 'the first entry'} to the
            statement date.
            {account.uncategorisedCount > 0 &&
              ` ${account.uncategorisedCount} statement line(s) are still uncategorised: deal with them first, or the difference will not reach zero.`}
          </p>
          <ErrorList errors={errors} />
          <div className="grid">
            <label>
              Statement date (period end)
              <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
            </label>
            <label>
              {card ? 'Amount owed on the statement (₹)' : 'Closing balance on the statement (₹)'}
              <input
                className="num"
                inputMode="decimal"
                value={closing}
                onChange={(e) => setClosing(e.target.value)}
              />
            </label>
          </div>
          <div>
            <button type="submit" className="primary" disabled={busy}>
              Start reconciliation
            </button>
          </div>
        </form>
      )}
      <section className="card flush">
        <h3 className="pad">History</h3>
        <table>
          <thead>
            <tr>
              <th>Period</th>
              <th>Status</th>
              <th className="num">Statement closing</th>
              <th>Completed</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} className={r.status === 'undone' ? 'inactive' : ''}>
                <td>
                  {r.isOpening ? (
                    <>Opening balance on {formatDate(r.periodEnd)}</>
                  ) : (
                    <Link to={`/accounting/bank-reconciliations/${r.id}`}>
                      {formatDate(r.periodStart)} – {formatDate(r.periodEnd)}
                    </Link>
                  )}
                </td>
                <td>
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                  {r.undoReason && <span className="small muted"> {r.undoReason}</span>}
                </td>
                <td className="num">
                  {formatInr(card ? -r.statementClosingPaise : r.statementClosingPaise)}
                </td>
                <td className="small">
                  {r.completedAt ? `${formatDate(r.completedAt)} by ${r.completedBy}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
