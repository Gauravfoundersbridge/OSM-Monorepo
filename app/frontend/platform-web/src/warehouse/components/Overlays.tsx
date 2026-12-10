import { ReactNode, useEffect, useState } from 'react';

function useEscape(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);
}

function Head({ title, onClose }: { title: string; onClose: () => void }): JSX.Element {
  return (
    <div className="wms-overlay-head">
      <h2>{title}</h2>
      <button type="button" aria-label="Close" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}): JSX.Element | null {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="wms-overlay" onClick={onClose}>
      <div
        className="wms-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <Head title={title} onClose={onClose} />
        <div className="wms-overlay-body">{children}</div>
        {footer && <div className="wms-overlay-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Side panel for small entity forms (zone, bin type, reason code). */
export function Drawer({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}): JSX.Element | null {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="wms-overlay" onClick={onClose}>
      <aside
        className="wms-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <Head title={title} onClose={onClose} />
        <div className="wms-overlay-body">{children}</div>
        {footer && <div className="wms-overlay-foot">{footer}</div>}
      </aside>
    </div>
  );
}

/**
 * Confirmation for destructive or irreversible actions. With `reasons`, a reason code must be
 * chosen before confirming (task.md §8 rule 7).
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  reasons,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  reasons?: { code: string; label: string }[];
  onConfirm: (reasonCode?: string) => void;
  onCancel: () => void;
}): JSX.Element | null {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  const needsReason = Boolean(reasons?.length);
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={`wms-btn ${danger ? 'danger' : 'primary'}`}
            disabled={needsReason && !reason}
            onClick={() => onConfirm(reason || undefined)}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div>{message}</div>
      {needsReason && (
        <label className="wms-field" style={{ marginTop: 12 }}>
          Reason
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select a reason…</option>
            {reasons!.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </Modal>
  );
}
