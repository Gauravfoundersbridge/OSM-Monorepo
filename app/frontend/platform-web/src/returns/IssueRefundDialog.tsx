import { useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatPaise } from '../orders/totals';
import { paiseToInput, parseRupees } from '../shared/format';
import { createRefund } from './api';
import {
  BankDetailsInput,
  REFUND_REASONS,
  REFUND_REASON_LABELS,
  REFUND_SOURCES,
  REFUND_SOURCE_LABELS,
  RefundReason,
  RefundRecord,
  RefundSource,
} from './types';
import { bankDetailsValid, cleanBankDetails } from './format';
import { Dialog } from './ui';

export function BankFields({
  value,
  onChange,
}: {
  value: BankDetailsInput;
  onChange: (next: BankDetailsInput) => void;
}): JSX.Element {
  return (
    <>
      <label>
        Account holder name
        <input
          maxLength={128}
          value={value.accountName}
          onChange={(e) => onChange({ ...value, accountName: e.target.value })}
        />
      </label>
      <label>
        Account number
        <input
          inputMode="numeric"
          maxLength={18}
          value={value.accountNumber}
          onChange={(e) => onChange({ ...value, accountNumber: e.target.value })}
        />
      </label>
      <label>
        IFSC
        <input
          maxLength={11}
          placeholder="HDFC0001234"
          value={value.ifsc}
          onChange={(e) => onChange({ ...value, ifsc: e.target.value.toUpperCase() })}
        />
      </label>
      <label>
        UPI ID (optional)
        <input
          maxLength={64}
          value={value.upiId ?? ''}
          onChange={(e) => onChange({ ...value, upiId: e.target.value })}
        />
      </label>
    </>
  );
}

/** "Issue refund" from the order record or a return (POST /refunds). */
export function IssueRefundDialog({
  orderId,
  orderNo,
  returnId,
  defaultAmountPaise,
  maxPaise,
  defaultSource,
  defaultReason = 'goodwill',
  onClose,
  onCreated,
}: {
  orderId: string;
  orderNo: string;
  returnId?: string;
  defaultAmountPaise?: number;
  /** Paid − already refunded, when known; the API enforces it too. */
  maxPaise?: number;
  defaultSource?: RefundSource;
  defaultReason?: RefundReason;
  onClose: () => void;
  onCreated: (refund: RefundRecord) => void;
}): JSX.Element {
  const [amount, setAmount] = useState(paiseToInput(defaultAmountPaise ?? 0));
  const [source, setSource] = useState<RefundSource>(defaultSource ?? 'gateway');
  const [reason, setReason] = useState<RefundReason>(defaultReason);
  const [note, setNote] = useState('');
  const [bank, setBank] = useState<BankDetailsInput>({
    accountName: '',
    accountNumber: '',
    ifsc: '',
  });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const paise = parseRupees(amount);
  const overMax = maxPaise != null && paise != null && paise > maxPaise;
  const needsBank = source === 'bank_transfer';
  const valid = !!paise && paise > 0 && !overMax && (!needsBank || bankDetailsValid(bank));

  async function submit() {
    if (!valid || paise == null) return;
    setBusy(true);
    setErrors([]);
    try {
      const refund = await createRefund({
        orderId,
        returnId,
        source,
        amountPaise: paise,
        reason,
        note: note.trim() || undefined,
        bankDetails: needsBank ? cleanBankDetails(bank) : undefined,
      });
      onCreated(refund);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Issue refund — ${orderNo}`}
      confirmLabel="Create refund"
      busy={busy}
      disabled={!valid}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      <p className="muted">
        Refunds above the approval limit wait in the Refunds queue for approval before they are
        sent.
      </p>
      <label>
        Amount (₹)
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={paise == null || overMax}
        />
        {maxPaise != null && <span className="faint">Up to {formatPaise(maxPaise)}</span>}
        {paise == null && <span className="danger">Enter an amount like 1250.50</span>}
        {overMax && <span className="danger">More than can still be refunded on this order</span>}
      </label>
      <label>
        Refund to
        <select value={source} onChange={(e) => setSource(e.target.value as RefundSource)}>
          {REFUND_SOURCES.map((s) => (
            <option key={s} value={s}>
              {REFUND_SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Reason
        <select value={reason} onChange={(e) => setReason(e.target.value as RefundReason)}>
          {REFUND_REASONS.map((r) => (
            <option key={r} value={r}>
              {REFUND_REASON_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      {needsBank && <BankFields value={bank} onChange={setBank} />}
      <label>
        Note (optional)
        <textarea
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
    </Dialog>
  );
}
