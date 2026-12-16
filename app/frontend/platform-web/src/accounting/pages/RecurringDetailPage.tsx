import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmountOrBlank, formatDate } from '../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { getRecurring, recurringAction, updateRecurring } from '../api';
import { RecurringBadge } from '../components/badges';
import { useEntity } from '../entityContext';
import { repeatLabel } from '../labels';
import { useChart } from '../useChart';

/** One recurring journal: schedule, the journal it creates, run history and controls. */
export function RecurringDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const { entity } = useEntity();
  const chart = useChart(entity.id);
  const profile = useAsync(() => getRecurring(id), id);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const names = useMemo(
    () => new Map((chart.data?.accounts ?? []).map((a) => [a.id, `${a.code} · ${a.name}`])),
    [chart.data],
  );

  async function act(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      await work();
      profile.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const p = profile.data;
  if (profile.loading && !p) return <Loading />;
  if (!p) return <ErrorList errors={profile.errors} />;

  return (
    <>
      <PageHeader
        title={
          <>
            {p.name} <RecurringBadge status={p.status} />
          </>
        }
        subtitle={`${repeatLabel(p.frequency, p.every)} from ${formatDate(p.startDate)}${p.endDate ? ` to ${formatDate(p.endDate)}` : ', no end date'}`}
        actions={
          <>
            <Link to="/accounting/recurring">All recurring journals</Link>
            {p.status === 'active' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => recurringAction(p.id, 'pause'))}
              >
                Pause
              </button>
            )}
            {p.status === 'paused' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => recurringAction(p.id, 'resume'))}
              >
                Resume
              </button>
            )}
            {(p.status === 'active' || p.status === 'paused') && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() =>
                  window.confirm('Stop this schedule for good?') &&
                  act(() => recurringAction(p.id, 'stop'))
                }
              >
                Stop
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={[...errors, ...chart.errors]} />
      {p.lastError && <div className="notice warning">Last run: {p.lastError}</div>}
      <section className="card details">
        <dl>
          <dt>Next run</dt>
          <dd>{p.nextRunDate ? formatDate(p.nextRunDate) : '—'}</dd>
          <dt>Runs so far</dt>
          <dd>{p.runsCount}</dd>
          <dt>Each run</dt>
          <dd>
            {p.autoPost ? 'Creates and posts the journal' : 'Saves a draft for review'}{' '}
            {(p.status === 'active' || p.status === 'paused') && (
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() =>
                  act(() => updateRecurring(p.id, p.version, { autoPost: !p.autoPost }))
                }
              >
                {p.autoPost ? 'Switch to drafts' : 'Switch to auto-post'}
              </button>
            )}
          </dd>
          {p.template.narration && (
            <>
              <dt>Notes</dt>
              <dd>{p.template.narration}</dd>
            </>
          )}
        </dl>
      </section>
      <section className="card">
        <h2>Journal it creates</h2>
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th className="num">Debits</th>
              <th className="num">Credits</th>
            </tr>
          </thead>
          <tbody>
            {p.template.lines.map((line, i) => (
              <tr key={i}>
                <td>{names.get(line.accountId) ?? '…'}</td>
                <td className="num">{formatAmountOrBlank(line.debitPaise)}</td>
                <td className="num">{formatAmountOrBlank(line.creditPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card flush">
        <h2 className="pad">Run history</h2>
        {!p.runs?.length && <p className="muted pad">No runs yet.</p>}
        {(p.runs?.length ?? 0) > 0 && (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Outcome</th>
                <th>Journal</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {p.runs?.map((run) => (
                <tr key={run.id}>
                  <td>{formatDate(run.runDate)}</td>
                  <td>
                    <Badge
                      tone={
                        run.outcome === 'posted'
                          ? 'success'
                          : run.outcome === 'draft'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {run.outcome}
                    </Badge>
                  </td>
                  <td>
                    {run.journalId ? (
                      <Link to={`/accounting/journals/${run.journalId}`}>Open</Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="muted small">{run.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
