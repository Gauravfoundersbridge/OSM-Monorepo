import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmount, formatDate } from '../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { listRecurring, runDueRecurring } from '../api';
import { RecurringBadge } from '../components/badges';
import { useEntity } from '../entityContext';
import { repeatLabel } from '../labels';
import { RunSummary } from '../types';

/** Zoho "Recurring Journals": schedules that create journals automatically. */
export function RecurringPage(): JSX.Element {
  const { entity } = useEntity();
  const list = useAsync(() => listRecurring(entity.id), entity.id);
  const [errors, setErrors] = useState<string[]>([]);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [running, setRunning] = useState(false);

  async function runNow() {
    setErrors([]);
    setRunning(true);
    try {
      setSummary(await runDueRecurring());
      list.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Recurring Journals"
        subtitle="Due journals are created every night at 00:30. Run now to create today's at once."
        actions={
          <>
            <button type="button" disabled={running} onClick={() => void runNow()}>
              {running ? 'Running…' : 'Run due now'}
            </button>
            <Link className="button primary" to="/accounting/recurring/new">
              + New recurring journal
            </Link>
          </>
        }
      />
      <ErrorList errors={[...list.errors, ...errors]} />
      {summary && (
        <div className="notice">
          {summary.profiles === 0
            ? 'Nothing was due.'
            : `${summary.posted} posted, ${summary.drafts} saved as draft, ${summary.failed} failed.`}{' '}
          <button type="button" className="link" onClick={() => setSummary(null)}>
            Dismiss
          </button>
        </div>
      )}
      <section className="card flush">
        {list.loading && !list.data && <Loading />}
        {list.data?.length === 0 && (
          <EmptyState title="No recurring journals">
            <Link to="/accounting/recurring/new">
              Set one up for rent, salaries or depreciation
            </Link>
          </EmptyState>
        )}
        {(list.data?.length ?? 0) > 0 && (
          <table>
            <thead>
              <tr>
                <th>Profile name</th>
                <th>Frequency</th>
                <th>Last run</th>
                <th>Next run</th>
                <th>Status</th>
                <th>Mode</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/accounting/recurring/${p.id}`}>{p.name}</Link>
                    {p.lastError && <div className="small off">{p.lastError}</div>}
                  </td>
                  <td>{repeatLabel(p.frequency, p.every)}</td>
                  <td>{formatDate(p.lastRunDate)}</td>
                  <td>{formatDate(p.nextRunDate)}</td>
                  <td>
                    <RecurringBadge status={p.status} />
                  </td>
                  <td className="muted">{p.autoPost ? 'Post' : 'Draft'}</td>
                  <td className="num">
                    {formatAmount(p.template.lines.reduce((s, l) => s + l.debitPaise, 0))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
