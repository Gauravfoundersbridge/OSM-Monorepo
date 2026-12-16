import { Link } from 'react-router-dom';
import { formatInr, todayIso } from '../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { listAccounts, listExceptions, listJournals, listPeriods, listRecurring } from '../api';
import { useEntity } from '../entityContext';

/** Accountant's landing page: cash, what needs attention, and shortcuts. */
export function OverviewPage(): JSX.Element {
  const { entity } = useEntity();
  const today = todayIso();
  const { data, errors, loading } = useAsync(async () => {
    const [accounts, drafts, exceptions, recurring, periods] = await Promise.all([
      listAccounts(entity.id, true, today),
      listJournals(entity.id, { status: 'draft', pageSize: 1 }),
      listExceptions({ status: 'open', entityId: entity.id }),
      listRecurring(entity.id),
      listPeriods(entity.id),
    ]);
    return { accounts, drafts, exceptions, recurring, periods };
  }, `${entity.id}:${today}`);

  const cash =
    data?.accounts.filter((a) => a.accountType === 'bank' || a.accountType === 'cash') ?? [];
  const cashTotal = cash.reduce((t, a) => t + (a.balancePaise ?? 0), 0);
  const current = data?.periods.find((p) => p.periodStart <= today && today <= p.periodEnd);
  const dueRecurring =
    data?.recurring.filter(
      (r) => r.status === 'active' && r.nextRunDate && r.nextRunDate <= today,
    ) ?? [];

  return (
    <>
      <PageHeader
        title={entity.name}
        subtitle={`${entity.legalName}${entity.pan ? ` · PAN ${entity.pan}` : ''}`}
        actions={
          <Link className="button primary" to="/accounting/journals/new">
            New journal
          </Link>
        }
      />
      <ErrorList errors={errors} />
      {loading && !data && <Loading />}
      {data && (
        <div className="cards">
          <div className="card stat">
            <span className="muted">Cash and bank</span>
            <strong>{formatInr(cashTotal)}</strong>
            <Link to="/accounting/accounts">Chart of accounts</Link>
          </div>
          <div className="card stat">
            <span className="muted">Draft journals</span>
            <strong>{data.drafts.total}</strong>
            <Link to="/accounting/journals">Review drafts</Link>
          </div>
          <div className={data.exceptions.total ? 'card stat attention' : 'card stat'}>
            <span className="muted">Posting exceptions</span>
            <strong>{data.exceptions.total}</strong>
            <Link to="/accounting/exceptions">Resolve</Link>
          </div>
          <div className="card stat">
            <span className="muted">Recurring journals due</span>
            <strong>{dueRecurring.length}</strong>
            <Link to="/accounting/recurring">Recurring journals</Link>
          </div>
          <div className="card stat">
            <span className="muted">Current period</span>
            <strong>{current ? current.name : 'None'}</strong>
            <span className="muted">
              {current ? current.status.replace('_', '-') : 'Create the fiscal year'}
            </span>
            <Link to="/accounting/periods">Periods and locks</Link>
          </div>
          <div className="card stat">
            <span className="muted">Reports</span>
            <Link to="/accounting/reports/trial-balance">Trial balance</Link>
            <Link to="/accounting/reports/general-ledger">General ledger</Link>
          </div>
        </div>
      )}
    </>
  );
}
