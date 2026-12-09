import { useState } from 'react';
import { errorMessages } from '../../shared/errors';
import { formatDate } from '../../shared/format';
import { ErrorList, Loading, Modal, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { changePeriod, createFiscalYear, listFiscalYears, listPeriods } from '../api';
import { PeriodBadge } from '../components/badges';
import { useEntity } from '../entityContext';
import { Period } from '../types';

type Action = 'soft-close' | 'lock' | 'reopen';
const ACTION_LABEL: Record<Action, string> = {
  'soft-close': 'Soft close',
  lock: 'Lock',
  reopen: 'Reopen',
};

/**
 * Financial years and monthly periods (Zoho "Transaction locking", stricter):
 * open → soft-closed (only automatic postings, flagged late) → locked (nothing posts).
 */
export function PeriodsPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(async () => {
    const [years, periods] = await Promise.all([
      listFiscalYears(entity.id),
      listPeriods(entity.id),
    ]);
    return { years, periods };
  }, entity.id);
  const [pending, setPending] = useState<{ period: Period; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      await work();
      setPending(null);
      setReason('');
      data.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const years = [...(data.data?.years ?? [])].reverse();
  const lastEnd = data.data?.years.at(-1)?.endDate;
  const nextYearDay = lastEnd
    ? new Date(Date.parse(`${lastEnd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    : null;

  return (
    <>
      <PageHeader
        title="Periods and Locks"
        subtitle="Soft-closed months accept only automatic postings (marked late). Locked months accept nothing."
        actions={
          nextYearDay && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => createFiscalYear(entity.id, nextYearDay))}
            >
              + Create next financial year
            </button>
          )
        }
      />
      <ErrorList errors={[...data.errors, ...(pending ? [] : errors)]} />
      {data.loading && !data.data && <Loading />}
      {years.map((year) => (
        <section className="card flush" key={year.id}>
          <div className="group-head">
            <h2>{year.name}</h2>
            <span className="muted">
              {formatDate(year.startDate)} – {formatDate(year.endDate)}
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Dates</th>
                <th>Status</th>
                <th>Last change</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.data?.periods
                .filter((p) => p.fiscalYearId === year.id)
                .map((period) => (
                  <tr key={period.id}>
                    <td>{period.name}</td>
                    <td className="muted">
                      {formatDate(period.periodStart)} – {formatDate(period.periodEnd)}
                    </td>
                    <td>
                      <PeriodBadge status={period.status} />
                    </td>
                    <td className="muted small">
                      {period.statusChangedBy
                        ? `${period.statusChangedBy}, ${formatDate(period.statusChangedAt)}`
                        : ''}
                    </td>
                    <td className="row-actions">
                      {period.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => setPending({ period, action: 'soft-close' })}
                        >
                          Soft close
                        </button>
                      )}
                      {period.status !== 'locked' && (
                        <button
                          type="button"
                          onClick={() => setPending({ period, action: 'lock' })}
                        >
                          Lock
                        </button>
                      )}
                      {period.status !== 'open' && (
                        <button
                          type="button"
                          onClick={() => setPending({ period, action: 'reopen' })}
                        >
                          Reopen
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
      {pending && (
        <Modal
          title={`${ACTION_LABEL[pending.action]} ${pending.period.name}`}
          onClose={() => setPending(null)}
          footer={
            <>
              <button type="button" onClick={() => setPending(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || (pending.action === 'reopen' && !reason.trim())}
                onClick={() =>
                  run(() =>
                    changePeriod(pending.period.id, pending.action, reason.trim() || undefined),
                  )
                }
              >
                {ACTION_LABEL[pending.action]}
              </button>
            </>
          }
        >
          <ErrorList errors={errors} />
          <p className="muted">
            {pending.action === 'lock'
              ? 'Nothing can be posted into a locked month. Automatic postings for it will wait in Posting Exceptions.'
              : pending.action === 'soft-close'
                ? 'Manual journals are blocked; automatic postings still come in and are marked late.'
                : 'Reopening is recorded with your reason.'}
          </p>
          <label>
            Reason{pending.action === 'reopen' ? '*' : ''}
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </Modal>
      )}
    </>
  );
}
