import { useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { isSampleId } from '../orders/sampleOrders';
import { formatPaise } from '../orders/totals';
import { listAllocations } from './api';
import { sampleAllocations, sampleDataEnabled } from './sampleAllocation';
import { AllocationRecord } from './types';

const STATUS_TONE: Record<string, string> = {
  active: 'ok',
  released: 'cancelled',
  superseded: 'on_hold',
};

/** Allocation tab: every decision, newest first, with the rule, override reason and candidates. */
export function AllocationLogTab({
  orderId,
  reloadKey,
}: {
  orderId: string;
  reloadKey: number;
}): JSX.Element {
  const [records, setRecords] = useState<AllocationRecord[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setErrors([]);
    if (isSampleId(orderId)) {
      setRecords(sampleAllocations(orderId));
      return;
    }
    listAllocations(orderId)
      .then((rows) => active && setRecords(rows))
      .catch((error: unknown) => {
        if (!active) return;
        if (sampleDataEnabled()) setRecords(sampleAllocations(orderId));
        else setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
  }, [orderId, reloadKey]);

  if (errors.length) return <ErrorList errors={errors} />;
  if (!records) return <p className="muted">Loading…</p>;
  if (!records.length)
    return (
      <div className="empty">
        <strong>Not allocated yet</strong>
        Each allocation, override, courier change and deallocation is logged here with the rule and
        the candidates that were considered.
      </div>
    );

  return (
    <ol className="alloc-log" aria-label="Allocation decisions">
      {records.map((r) => (
        <li key={r.id} className="alloc-entry">
          <div className="card-head">
            <div>
              <strong>
                {r.locationName}
                {r.courierName ? ` · ${r.courierName}` : ' · courier at pack'}
                {r.mode ? ` · ${r.mode}` : ''}
              </strong>{' '}
              <span className={`badge ${STATUS_TONE[r.status] ?? ''}`}>{r.status}</span>{' '}
              {r.isOverride && <span className="flag warn">Override</span>}
              <div className="cell-sub">
                {formatDateTime(r.decidedAt)} · {r.decidedBy === 'auto' ? 'Automatic' : 'Manual'}
                {r.actor ? ` by ${r.actor}` : ''}
              </div>
            </div>
            <button
              type="button"
              className="ghost"
              aria-expanded={open === r.id}
              onClick={() => setOpen(open === r.id ? null : r.id)}
            >
              {open === r.id ? 'Hide candidates' : 'Show candidates'}
            </button>
          </div>
          <div className="muted">
            {r.ruleName
              ? `Rule "${r.ruleName}"${r.ruleVersion ? ` v${r.ruleVersion}` : ''}`
              : `Strategy: ${(r.strategy ?? 'balanced').replace(/_/g, ' ')}`}
            {r.reason ? ` · Reason: ${r.reason}` : ''}
          </div>
          {open === r.id && (
            <div className="table-wrap">
              <table aria-label="Candidates">
                <thead>
                  <tr>
                    <th>Courier · mode</th>
                    <th>Serviceable</th>
                    <th className="num">Cost</th>
                    <th className="num">TAT</th>
                    <th className="num">Score</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(r.candidates?.couriers ?? []).map((c) => (
                    <tr key={`${c.courierAccountId}|${c.mode}`}>
                      <td>
                        {c.courierName} · {c.mode}
                      </td>
                      <td>{c.serviceable ? 'Yes' : (c.reason ?? 'No')}</td>
                      <td className="num">
                        {c.costPaise == null ? '—' : formatPaise(c.costPaise)}
                      </td>
                      <td className="num">{c.tatDays == null ? '—' : `${c.tatDays} d`}</td>
                      <td className="num">{c.score == null ? '—' : c.score.toFixed(3)}</td>
                      <td>
                        {c.courierAccountId === r.recommended?.courierAccountId &&
                          c.mode === r.recommended?.mode && (
                            <span className="badge ok">Recommended</span>
                          )}{' '}
                        {c.courierAccountId === r.courierAccountId && c.mode === r.mode && (
                          <span className="badge allocated">Chosen</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="cell-sub">
                Locations considered:{' '}
                {(r.candidates?.locations ?? [])
                  .map((l) => `${l.rank}. ${l.name}${l.fullStock ? '' : ' (short)'}`)
                  .join(' · ') || '—'}
              </div>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
