import { NavLink } from 'react-router-dom';
import type {
  ExpectationStatus,
  GrnStatus,
  PutawayTaskStatus,
  QcLineStatus,
  QcOutcome,
} from '../../api/types';
import { StatusBadge, Tone } from '../../components';
import { INBOUND_TABS } from './inbound-utils';

export function InboundNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Inbound">
      {INBOUND_TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/inbound/${t.to}`}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

const TONES: Record<string, Tone> = {
  // expectations
  expected: 'blue',
  overdue: 'red',
  partially_received: 'amber',
  received: 'green',
  closed: 'grey',
  cancelled: 'grey',
  // GRNs
  open: 'blue',
  counting: 'blue',
  qc_pending: 'amber',
  qc_done: 'teal',
  putaway_pending: 'purple',
  posted: 'green',
  // QC lines and put-away tasks
  not_required: 'grey',
  pending: 'amber',
  passed: 'green',
  failed: 'red',
  partial: 'orange',
  pass: 'green',
  fail: 'red',
  in_progress: 'blue',
  done: 'green',
  exception: 'red',
};

const LABELS: Record<string, string> = {
  qc_pending: 'In QC',
  qc_done: 'QC done',
  putaway_pending: 'Put-away pending',
  posted: 'Posted',
  pass: 'Passed',
  fail: 'Failed',
};

export function InboundStatus({
  status,
}: {
  status: ExpectationStatus | GrnStatus | QcLineStatus | QcOutcome | PutawayTaskStatus;
}): JSX.Element {
  return <StatusBadge status={status} tone={TONES[status] ?? 'grey'} label={LABELS[status]} />;
}

/** "120 of 130" with the short / over part called out. */
export function ReceivedOf({
  received,
  expected,
}: {
  received: number;
  expected: number;
}): JSX.Element {
  const fmt = (n: number): string => n.toLocaleString('en-IN');
  if (!expected) return <>{fmt(received)}</>;
  const diff = received - expected;
  return (
    <>
      {fmt(received)} <span className="wms-muted">of {fmt(expected)}</span>
      {diff !== 0 && received > 0 && (
        <span className={`wms-block ${diff > 0 ? 'wms-over' : 'wms-short'}`}>
          {diff > 0 ? `+${fmt(diff)} over` : `${fmt(-diff)} short`}
        </span>
      )}
    </>
  );
}
