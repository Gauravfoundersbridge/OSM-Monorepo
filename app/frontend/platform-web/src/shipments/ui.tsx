import { ReactNode, useEffect } from 'react';
import { statusLabel } from './format';
import { STATUS_TONE, ShipmentStatus } from './types';

export function StatusChip({ status }: { status: ShipmentStatus | string }): JSX.Element {
  const tone = STATUS_TONE[status as ShipmentStatus] ?? 'neutral';
  return <span className={`ship-chip ${tone}`}>{statusLabel(status)}</span>;
}

const PROVIDER_COLOURS: Record<string, string> = {
  delhivery: '#e1251b',
  bluedart: '#1d3f91',
  xpressbees: '#f7a600',
  ecom_express: '#00a651',
  dtdc: '#0067b1',
  shadowfax: '#111827',
  shiprocket: '#6f42c1',
  ekart: '#2874f0',
};

/** Courier mark: brand-coloured initials (no logo files in the repo). */
export function CourierMark({ code, label }: { code: string; label?: string }): JSX.Element {
  const text = (label ?? code)
    .replace(/[^A-Za-z]/g, '')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className="courier-mark"
      aria-hidden="true"
      style={{ background: PROVIDER_COLOURS[code] ?? 'var(--text-3)' }}
    >
      {text}
    </span>
  );
}

/** ClickPost-style progress: the main path with the current step highlighted; NDR / RTO branch. */
const MAIN_STEPS: { key: string; label: string; reached: ShipmentStatus[] }[] = [
  { key: 'created', label: 'Created', reached: [] },
  {
    key: 'label',
    label: 'Label',
    reached: [
      'label_generated',
      'manifested',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'ndr',
      'rto_initiated',
      'rto_in_transit',
      'rto_delivered',
      'lost',
      'damaged',
    ],
  },
  {
    key: 'pickup',
    label: 'Picked up',
    reached: [
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'ndr',
      'rto_initiated',
      'rto_in_transit',
      'rto_delivered',
      'lost',
      'damaged',
    ],
  },
  {
    key: 'transit',
    label: 'In transit',
    reached: [
      'in_transit',
      'out_for_delivery',
      'delivered',
      'ndr',
      'rto_initiated',
      'rto_in_transit',
      'rto_delivered',
    ],
  },
  { key: 'ofd', label: 'Out for delivery', reached: ['out_for_delivery', 'delivered', 'ndr'] },
  { key: 'delivered', label: 'Delivered', reached: ['delivered'] },
];

export function ShipmentStepper({
  status,
  attempts = 0,
}: {
  status: ShipmentStatus;
  attempts?: number;
}): JSX.Element {
  const branch =
    status === 'ndr'
      ? { label: `NDR · attempt ${Math.max(1, attempts)}`, tone: 'warn' }
      : status.startsWith('rto')
        ? { label: statusLabel(status), tone: 'bad' }
        : status === 'lost' || status === 'damaged'
          ? { label: statusLabel(status), tone: 'bad' }
          : status === 'cancelled'
            ? { label: 'Cancelled', tone: 'neutral' }
            : null;
  const reachedIndex = MAIN_STEPS.reduce(
    (last, step, i) => (i === 0 || step.reached.includes(status) ? i : last),
    0,
  );
  return (
    <ol className="stepper" aria-label="Shipment progress">
      {MAIN_STEPS.map((step, i) => {
        const done = i <= reachedIndex && status !== 'cancelled';
        const current = i === reachedIndex && !branch;
        return (
          <li
            key={step.key}
            className={`${done ? 'done' : ''}${current ? ' current' : ''}`}
            aria-current={current ? 'step' : undefined}
          >
            <span className="dot">{done ? '✓' : i + 1}</span>
            <span className="step-label">{step.label}</span>
          </li>
        );
      })}
      {branch && (
        <li className={`branch ${branch.tone}`} aria-current="step">
          <span className="dot">!</span>
          <span className="step-label">{branch.label}</span>
        </li>
      )}
    </ol>
  );
}

export function Dialog({
  title,
  children,
  onClose,
  wide,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}): JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className={`dialog card${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
