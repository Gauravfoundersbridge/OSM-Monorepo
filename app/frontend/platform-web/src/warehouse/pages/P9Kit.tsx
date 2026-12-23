import { ReactNode, useState } from 'react';
import { Modal, StatusBadge, TextInput } from '../components';
import { errorParts } from './outbound/outbound-utils';
import { P9_ERRORS, P9_LABELS, P9_TONES } from './p9-utils';

/** Status chip for P9 documents (receipts, count tasks and lines, STNs, kitting orders). */
export function P9Status({ status, label }: { status: string; label?: string }): JSX.Element {
  return (
    <StatusBadge
      status={status}
      tone={P9_TONES[status] ?? 'grey'}
      label={label ?? P9_LABELS[status]}
    />
  );
}

/** A refusal from the server, shown loudly: the plain-English headline, then the detail. */
export function ActionError({ message }: { message: string }): JSX.Element {
  const { code, detail } = errorParts(message);
  return (
    <div className="wms-banner error" role="alert">
      <strong>{(code && P9_ERRORS[code]) ?? 'Not accepted'}</strong>
      {code ? `${code}: ${detail}` : detail}
    </div>
  );
}

/**
 * Asks for a free-text reason (cancel, reject, dispute) before an irreversible action.
 * `optional` lets the action go ahead without one.
 */
export function ReasonDialog({
  title,
  message,
  label = 'Reason',
  confirmLabel,
  danger,
  optional,
  busy,
  failure,
  onConfirm,
  onClose,
}: {
  title: string;
  message?: ReactNode;
  label?: string;
  confirmLabel: string;
  danger?: boolean;
  optional?: boolean;
  busy?: boolean;
  failure?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Back
          </button>
          <button
            type="button"
            className={`wms-btn ${danger ? 'danger' : 'primary'}`}
            disabled={busy || (!optional && !reason.trim())}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {failure && <ActionError message={failure} />}
      {message && <p>{message}</p>}
      <TextInput
        label={optional ? `${label} (optional)` : label}
        value={reason}
        maxLength={500}
        autoFocus
        onChange={(e) => setReason(e.target.value)}
      />
    </Modal>
  );
}
