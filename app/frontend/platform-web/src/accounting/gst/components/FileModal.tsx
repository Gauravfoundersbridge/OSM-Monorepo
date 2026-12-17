import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Modal } from '../../../shared/ui';
import { ARN } from '../gstForm';
import { markFiled } from '../gstApi';
import { GstReturn } from '../gstTypes';

/** ARN and filing date (GSTR-3B adds the bank it was paid from). */
export function FileModal({
  title,
  ret,
  onClose,
  onFiled,
  cashPaise,
  bankAccounts,
}: {
  title: string;
  ret: GstReturn;
  onClose: () => void;
  onFiled: (r: GstReturn) => void;
  cashPaise?: number;
  bankAccounts?: Array<{ accountId: string; name: string }>;
}): JSX.Element {
  const [arn, setArn] = useState('');
  const [filedOn, setFiledOn] = useState(todayIso());
  const [bank, setBank] = useState(bankAccounts?.[0]?.accountId ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = arn.trim().toUpperCase();
    if (!ARN.test(value))
      return setErrors(['The ARN is 14–15 letters and digits, as on the filing acknowledgement']);
    setBusy(true);
    try {
      onFiled(
        await markFiled(ret.id, {
          arn: value,
          filedOn,
          ...(cashPaise ? { paidFromAccountId: bank } : {}),
        }),
      );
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
          <button type="submit" form="file-return" className="primary" disabled={busy}>
            Mark as filed
          </button>
        </>
      }
    >
      <form id="file-return" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="muted small">
          Only after the return is filed on the GST portal.{' '}
          {ret.returnType === 'gstr1'
            ? 'The period’s sales documents are then locked.'
            : 'Books then posts the set-off journal: output tax cleared against the credit used and the cash paid.'}
        </p>
        <label>
          ARN (acknowledgement reference number)
          <input
            value={arn}
            onChange={(e) => setArn(e.target.value)}
            placeholder="AA271126001234X"
            autoFocus
          />
        </label>
        <label>
          Filed on
          <input type="date" value={filedOn} onChange={(e) => setFiledOn(e.target.value)} />
        </label>
        {!!cashPaise && (
          <label>
            Tax paid ({formatInr(cashPaise)}) from
            <select value={bank} onChange={(e) => setBank(e.target.value)}>
              {(bankAccounts ?? []).map((b) => (
                <option key={b.accountId} value={b.accountId}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </form>
    </Modal>
  );
}
