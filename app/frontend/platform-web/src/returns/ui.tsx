import { ReactNode, useEffect } from 'react';
import { formatDateTime } from '../orders/format';
import { TimelineEntry } from './types';

/** Modal used by every returns / refunds / RTO action (same markup as the NDR dialogs). */
export function Dialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  busy,
  disabled,
  danger,
  wide,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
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
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Go back
          </button>
          <button
            type="button"
            className={danger ? 'danger solid' : 'primary'}
            disabled={busy || disabled}
            onClick={onConfirm}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function KV({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Timeline({
  entries,
  empty = 'Nothing has happened yet.',
}: {
  entries: TimelineEntry[];
  empty?: string;
}): JSX.Element {
  if (!entries.length) return <div className="empty">{empty}</div>;
  return (
    <ol className="timeline">
      {[...entries]
        .map((e, i) => ({ e, i }))
        .sort((a, b) => b.e.at.localeCompare(a.e.at) || b.i - a.i)
        .map(({ e, i }) => (
          <li key={`${e.at}-${i}`}>
            <span className="tl-dot" />
            <div>
              <strong>{e.summary}</strong>
              <div className="cell-sub">
                {e.kind.replace(/_/g, ' ')} · {formatDateTime(e.at)}
                {e.by ? ` · ${e.by}` : ''}
              </div>
            </div>
          </li>
        ))}
    </ol>
  );
}

/** Status tabs with counts, as on the NDR workbench. */
export function StatusTabs<T extends string>({
  label,
  tabs,
  labels,
  active,
  counts,
  onChange,
}: {
  label: string;
  tabs: readonly T[];
  labels: Record<T, string>;
  active: T;
  counts: Partial<Record<T, number>>;
  onChange: (tab: T) => void;
}): JSX.Element {
  return (
    <div className="status-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={active === t}
          className={active === t ? 'active' : undefined}
          onClick={() => onChange(t)}
        >
          {labels[t]}
          {counts[t] != null && <span className="count">{counts[t]}</span>}
        </button>
      ))}
    </div>
  );
}
