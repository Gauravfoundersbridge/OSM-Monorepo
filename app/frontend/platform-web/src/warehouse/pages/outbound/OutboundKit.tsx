import { NavLink } from 'react-router-dom';
import type { ManifestStatus, PackageStatus, StockCheck, WeightStatus } from '../../api/types';
import { StatusBadge, Tone } from '../../components';
import { formatQty } from '../page-utils';
import { errorParts, formatGrams, OUTBOUND_TABS, PACK_ERRORS, progressPct } from './outbound-utils';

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

const PACKAGE: Record<PackageStatus, { tone: Tone; label: string }> = {
  open: { tone: 'amber', label: 'Packing' },
  closed: { tone: 'teal', label: 'Packed' },
  manifested: { tone: 'blue', label: 'Manifested' },
  dispatched: { tone: 'green', label: 'Dispatched' },
  unpacked: { tone: 'grey', label: 'Unpacked' },
};

export function PackageStatusBadge({ status }: { status: PackageStatus }): JSX.Element {
  const s = PACKAGE[status] ?? { tone: 'grey' as Tone, label: status };
  return <StatusBadge status={status} tone={s.tone} label={s.label} />;
}

const MANIFEST: Record<ManifestStatus, { tone: Tone; label: string }> = {
  open: { tone: 'blue', label: 'Open' },
  closed: { tone: 'amber', label: 'Closed, awaiting signature' },
  dispatched: { tone: 'green', label: 'Dispatched' },
};

export function ManifestStatusBadge({ status }: { status: ManifestStatus }): JSX.Element {
  const s = MANIFEST[status] ?? { tone: 'grey' as Tone, label: status };
  return <StatusBadge status={status} tone={s.tone} label={s.label} />;
}

const WEIGHT: Record<WeightStatus, { tone: Tone; label: string }> = {
  pending: { tone: 'grey', label: 'Not weighed' },
  ok: { tone: 'green', label: 'Weight OK' },
  out_of_tolerance: { tone: 'red', label: 'Out of tolerance' },
  overridden: { tone: 'orange', label: 'Overridden' },
  unchecked: { tone: 'grey', label: 'Unchecked (no SKU weights)' },
};

export function WeightStatusBadge({ status }: { status: WeightStatus }): JSX.Element {
  const s = WEIGHT[status] ?? { tone: 'grey' as Tone, label: status };
  return <StatusBadge status={status} tone={s.tone} label={s.label} />;
}

/** "1,240 g" plus a "manual" flag when the weight was typed instead of read from a scale. */
export function WeightValue({
  weightG,
  source,
}: {
  weightG: number | null;
  source: 'scale' | 'manual' | null;
}): JSX.Element {
  return (
    <>
      {formatGrams(weightG)}
      {weightG !== null && source === 'manual' && (
        <>
          {' '}
          <StatusBadge status="manual" tone="orange" label="Manual" />
        </>
      )}
      {weightG !== null && source === 'scale' && <span className="wms-muted"> scale</span>}
    </>
  );
}

/** A refusal from the server, shown loudly: the plain-English headline, then the detail. */
export function LoudError({ message }: { message: string }): JSX.Element {
  const { code, detail } = errorParts(message);
  return (
    <div className="wms-banner error" role="alert">
      <strong>{(code && PACK_ERRORS[code]) ?? 'Not accepted'}</strong>
      {code ? `${code}: ${detail}` : detail}
    </div>
  );
}
