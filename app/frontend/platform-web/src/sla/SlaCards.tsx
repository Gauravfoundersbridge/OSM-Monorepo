import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { orSample } from '../allocation/sampleAllocation';
import { getSlaSummary } from './api';
import { sampleSummary } from './sampleSla';
import { SLA_KINDS, SLA_KIND_LABELS, SlaSummary } from './types';

/** Control tower SLA cards: open breaches by step, orders at risk, today's pickup cut-offs. */
export function SlaCards(): JSX.Element | null {
  const [summary, setSummary] = useState<SlaSummary | null>(null);
  const [sample, setSample] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    orSample(() => getSlaSummary(), sampleSummary)
      .then(({ value, sample: s }) => {
        if (!active) return;
        setSummary(value);
        setSample(s);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  if (failed) return null;
  const open = summary
    ? Object.values(summary.openBreaches).reduce((a, b) => a + (b ?? 0), 0)
    : null;
  const now = new Date();
  const minutesNow = now.getHours() * 60 + now.getMinutes();
  const cutoffs = [...(summary?.cutoffsToday ?? [])].sort((a, b) =>
    a.cutoffTime.localeCompare(b.cutoffTime),
  );

  return (
    <section className="sla-cards" aria-label="SLA">
      <Link className={`stat-tile${open ? ' bad' : ' good'}`} to="/orders/all?sla=breached">
        <span className="stat-label">Open SLA breaches{sample ? ' (sample)' : ''}</span>
        <span className="stat-value">{open ?? '—'}</span>
        <span className="stat-hint">
          {summary
            ? SLA_KINDS.filter((k) => summary.openBreaches[k])
                .map((k) => `${SLA_KIND_LABELS[k]} ${summary.openBreaches[k]}`)
                .join(' · ') || 'None open'
            : ' '}
        </span>
      </Link>
      <Link
        className={`stat-tile${summary?.atRisk ? ' warn' : ''}`}
        to="/orders/all?sla=risk&sort=sla"
      >
        <span className="stat-label">At risk (due within 2 h)</span>
        <span className="stat-value">{summary?.atRisk ?? '—'}</span>
        <span className="stat-hint">Sorted by least time left</span>
      </Link>
      <div className="card sla-cutoff-card">
        <div className="card-head">
          <h2>Today&apos;s pickup cut-offs</h2>
          <span className="card-sub">
            <Link to="/orders/sla">Breaches desk</Link> ·{' '}
            <Link to="/orders/settings/sla">Edit cut-offs</Link>
          </span>
        </div>
        {cutoffs.length === 0 ? (
          <p className="muted">{summary ? 'No cut-offs today.' : 'Loading…'}</p>
        ) : (
          <ul className="cutoff-list">
            {cutoffs.map((c) => {
              const [h, m] = c.cutoffTime.split(':').map(Number);
              const left = h * 60 + m - minutesNow;
              return (
                <li key={`${c.locationId}|${c.courierAccountId ?? ''}|${c.cutoffTime}`}>
                  <span>
                    <strong>{c.cutoffTime}</strong> {c.locationName} ·{' '}
                    {c.courierName ?? 'any courier'}
                  </span>
                  <span className={left < 0 ? 'faint' : left < 60 ? 'warn-text' : 'muted'}>
                    {c.pendingOrders} pending ·{' '}
                    {left < 0
                      ? 'passed'
                      : left < 60
                        ? `${left} min left`
                        : `${Math.floor(left / 60)} h left`}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
