import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { listBankAccounts } from '../bankingApi';
import { ACCOUNT_TYPE_LABELS } from '../bankingForm';
import { BankAccount } from '../bankingTypes';

/** Banking overview (Zoho "Banking"): one card per account, books against the bank. */
export function BankingPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => listBankAccounts(entity.id), `${entity.id}|bank-accounts`);
  const accounts = data.data ?? [];
  const active = accounts.filter((a) => a.isActive);
  const waiting = active.reduce((sum, a) => sum + a.uncategorisedCount, 0);

  return (
    <>
      <PageHeader
        title="Banking"
        subtitle="Your bank, card and cash accounts. Import a statement, deal with each line, then reconcile."
        actions={
          <Link className="button primary" to="/accounting/banking/new">
            + Add account
          </Link>
        }
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading what="bank accounts" />}
      {data.data && !accounts.length && (
        <EmptyState title="No bank accounts yet">
          <p>
            Add your current account (with its balance on the day your books start), then import its
            statement.
          </p>
          <Link className="button primary" to="/accounting/banking/new">
            + Add account
          </Link>
        </EmptyState>
      )}
      {active.length > 0 && (
        <p className="muted">
          {waiting
            ? `${waiting} statement line${waiting === 1 ? '' : 's'} waiting to be dealt with.`
            : 'Every imported line is dealt with.'}
        </p>
      )}
      <div className="cards bank-cards">
        {accounts.map((a) => (
          <AccountCard key={a.id} account={a} />
        ))}
      </div>
    </>
  );
}

function AccountCard({ account: a }: { account: BankAccount }): JSX.Element {
  const off = a.differencePaise !== null && a.differencePaise !== 0;
  return (
    <section
      className={`card stat bank-card${a.uncategorisedCount || off ? ' attention' : ''}${a.isActive ? '' : ' inactive'}`}
      aria-label={a.name}
    >
      <div className="bank-card-head">
        <Link to={`/accounting/banking/${a.id}`}>
          <strong className="bank-name">{a.name}</strong>
        </Link>
        {!a.isActive && <Badge>Inactive</Badge>}
      </div>
      <span className="small muted">
        {ACCOUNT_TYPE_LABELS[a.type]}
        {a.accountNoLast4 && ` ••${a.accountNoLast4}`} · {a.ledgerCode}
      </span>
      <dl className="bank-figures">
        <dt>{a.type === 'credit_card' ? 'Owed, in the books' : 'In the books'}</dt>
        <dd>{formatInr(a.booksBalancePaise)}</dd>
        <dt>Bank says</dt>
        <dd>
          {a.bankBalancePaise === null ? (
            <span className="muted">No statement yet</span>
          ) : (
            <>
              {formatInr(a.bankBalancePaise)}
              <div className="small muted">on {formatDate(a.bankBalanceDate)}</div>
            </>
          )}
        </dd>
        {a.differencePaise !== null && (
          <>
            <dt>Difference</dt>
            <dd className={off ? 'off' : 'ok'}>{formatInr(a.differencePaise)}</dd>
          </>
        )}
      </dl>
      <div className="small">
        {a.uncategorisedCount ? (
          <Link to={`/accounting/banking/${a.id}`}>
            <Badge tone="warning">{a.uncategorisedCount} uncategorised</Badge>
          </Link>
        ) : (
          <Badge tone="success">Nothing waiting</Badge>
        )}{' '}
        <span className="muted">
          {a.lastReconciledOn
            ? `Reconciled to ${formatDate(a.lastReconciledOn)}`
            : 'Never reconciled'}
        </span>
      </div>
      <div className="row-actions left">
        <Link to={`/accounting/banking/${a.id}/import`}>Import statement</Link>
        <Link to={`/accounting/banking/${a.id}/reconcile`}>Reconcile</Link>
      </div>
    </section>
  );
}
