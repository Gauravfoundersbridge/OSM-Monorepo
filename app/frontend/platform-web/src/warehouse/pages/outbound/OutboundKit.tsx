import { NavLink } from 'react-router-dom';
import type { StockCheck } from '../../api/types';
import { StatusBadge, Tone } from '../../components';
import { formatQty } from '../page-utils';
import { OUTBOUND_TABS, progressPct } from './outbound-utils';

export function OutboundNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Outbound">
      {OUTBOUND_TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/outbound/${t.to}`}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

const TONES: Record<string, Tone> = {
  // orders
  ready: 'blue',
  waved: 'purple',
  picking: 'amber',
  picked: 'green',
  packing: 'teal',
  packed: 'teal',
  dispatched: 'green',
  returned_to_oms: 'grey',
  cancelled: 'grey',
  // waves
  draft: 'grey',
  released: 'blue',
  complete: 'green',
  // pick lists and lines
  open: 'blue',
  assigned: 'purple',
  in_progress: 'amber',
  completed: 'green',
  short: 'red',
  // count tasks
  submitted: 'green',
};

const LABELS: Record<string, string> = {
  returned_to_oms: 'Returned to OMS',
  in_progress: 'In progress',
};

export function OutboundStatus({ status }: { status: string }): JSX.Element {
  return <StatusBadge status={status} tone={TONES[status] ?? 'grey'} label={LABELS[status]} />;
}

const STOCK: Record<StockCheck, { tone: Tone; label: string }> = {
  ok: { tone: 'green', label: 'Stock OK' },
  at_risk: { tone: 'amber', label: 'At risk' },
  not_reserved: { tone: 'red', label: 'Not reserved' },
};

/** Live stock check on a ready order (task.md P7-BE-01). */
export function StockCheckBadge({ check }: { check: StockCheck | null }): JSX.Element {
  if (!check) return <span className="wms-muted">—</span>;
  return <StatusBadge status={check} tone={STOCK[check].tone} label={STOCK[check].label} />;
}

/** "12 / 20 · 1 short" with a bar. */
export function PickProgress({
  units,
  picked,
  short,
}: {
  units: number;
  picked: number;
  short: number;
}): JSX.Element {
  const pct = progressPct(units, picked, short);
  return (
    <div className="wms-progress" title={`${pct}% done`}>
      <span>
        {formatQty(picked)} / {formatQty(units)}
        {short > 0 && <span className="wms-short"> · {formatQty(short)} short</span>}
      </span>
      <progress max={100} value={pct} aria-label={`${pct}% picked`} />
    </div>
  );
}
