import { ReactNode, useEffect, useState } from 'react';
import { Reason } from './types';

/** Same marker the module screens use, so made-up rows are never mistaken for real ones. */
export function SampleBanner({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div className="sample-banner" role="note">
      <strong>Sample data.</strong>{' '}
      {children ??
        'The order service returned nothing or could not be reached, so these rows are made up for demos and UI testing. Changes stay in this browser tab.'}
    </div>
  );
}

/** Hold / cancel need a reason code from the catalogue (§8.8) and an optional note. */
export function ReasonDialog({
  title,
  intro,
  reasons,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  intro?: string;
  reasons: Reason[];
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: (reasonCode: string, note?: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {intro && <p className="muted">{intro}</p>}
        <label>
          Reason
          <select autoFocus value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">Choose a reason</option>
            {reasons.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Note (optional)
          <textarea
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Go back
          </button>
          <button
            type="button"
            className={danger ? 'danger solid' : 'primary'}
            disabled={!code || busy}
            onClick={() => onConfirm(code, note.trim() || undefined)}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
