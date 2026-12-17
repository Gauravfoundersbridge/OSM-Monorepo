import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Modal } from '../../../shared/ui';

/** Asks for a reason, then runs the action (void, cancel…). */
export function ReasonModal({
  title,
  label = 'Reason',
  action,
  onClose,
  onDone,
  extra,
}: {
  title: string;
  label?: string;
  action: (reason: string) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
  extra?: string;
}): JSX.Element {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setErrors(['Write the reason']);
    setBusy(true);
    try {
      await action(reason.trim());
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="reason-form" className="primary danger" disabled={busy}>
            {title}
          </button>
        </>
      }
    >
      <form id="reason-form" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        {extra && <p className="small muted">{extra}</p>}
        <label>
          {label}
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
      </form>
    </Modal>
  );
}
