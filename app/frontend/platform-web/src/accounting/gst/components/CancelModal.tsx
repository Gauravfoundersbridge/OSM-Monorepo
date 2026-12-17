import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Modal } from '../../../shared/ui';
import { CANCEL_REASONS } from '../gstForm';

/** Reason code (1–4) and remarks, then cancel (IRN or e-way bill). */
export function CancelModal({
  title,
  note,
  action,
  onClose,
  onDone,
}: {
  title: string;
  note: string;
  action: (code: number, remarks: string) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [code, setCode] = useState(2);
  const [remarks, setRemarks] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (remarks.trim().length < 3) return setErrors(['Write a remark']);
    try {
      await action(code, remarks.trim());
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Keep it
          </button>
          <button type="submit" form="cancel-form" className="primary danger">
            Cancel it
          </button>
        </>
      }
    >
      <form id="cancel-form" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">{note}</p>
        <label>
          Reason
          <select value={code} onChange={(e) => setCode(Number(e.target.value))}>
            {Object.entries(CANCEL_REASONS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Remarks
          <input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={100} />
        </label>
      </form>
    </Modal>
  );
}
