import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { MODE_LABELS } from '../../receivables/paymentForm';
import { autoAllocateBills, billAllocationsFrom, openBills } from '../purchaseForm';
import { listBills, undoPayableApplication } from '../purchasesApi';
import { Bill, BillAllocation, PayableApplication } from '../purchaseTypes';

function applicationLabel(a: PayableApplication): string {
  if (a.targetKind === 'refund')
    return `Refund received${a.refundMode ? ` · ${MODE_LABELS[a.refundMode]}` : ''}`;
  return a.sourceKind === 'payment' ? 'Payment' : 'Vendor credit';
}

/**
 * Uses of a payment made or vendor credit (or, on a bill, what paid it), each with Undo.
 * `side` = 'source' lists the bills paid (on a payment/credit); 'bill' lists the payers.
 */
export function PayableApplicationsTable({
  applications,
  side,
  onChanged,
  canUndo = true,
}: {
  applications: PayableApplication[];
  side: 'source' | 'bill';
  onChanged: () => void;
  canUndo?: boolean;
}): JSX.Element {
  const [undoing, setUndoing] = useState<PayableApplication | null>(null);
  if (!applications.length) return <p className="muted small pad">Nothing yet.</p>;
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Type</th>
            <th>{side === 'source' ? 'Bill / refund' : 'Payment / credit'}</th>
            <th>Journal</th>
            <th className="num">Amount</th>
            <th>Status</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {applications.map((a) => (
            <tr key={a.id} className={a.status === 'undone' ? 'inactive' : ''}>
              <td>{formatDate(a.appliedDate)}</td>
              <td>{applicationLabel(a)}</td>
              <td>
                {side === 'source' ? (
                  a.billId ? (
                    <Link to={`/accounting/bills/${a.billId}`}>{a.billNo}</Link>
                  ) : (
                    (a.referenceNo ?? a.note ?? '')
                  )
                ) : a.paymentId ? (
                  <Link to={`/accounting/payments-made/${a.paymentId}`}>{a.sourceNo}</Link>
                ) : a.vendorCreditId ? (
                  <Link to={`/accounting/vendor-credits/${a.vendorCreditId}`}>{a.sourceNo}</Link>
                ) : (
                  ''
                )}
              </td>
              <td>
                {a.journalId ? (
                  <Link to={`/accounting/journals/${a.journalId}`}>{a.journalNo}</Link>
                ) : (
                  <span className="muted small">in {a.journalNo ?? 'the payment journal'}</span>
                )}
              </td>
              <td className="num">{formatInr(a.amountPaise)}</td>
              <td>
                {a.status === 'active' ? (
                  <Badge tone="success">Active</Badge>
                ) : (
                  <Badge tone="neutral">Undone</Badge>
                )}
              </td>
              <td>
                {canUndo && a.status === 'active' && (
                  <button type="button" onClick={() => setUndoing(a)}>
                    Undo
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {undoing && (
        <UndoModal
          application={undoing}
          onClose={() => setUndoing(null)}
          onDone={() => {
            setUndoing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function UndoModal({
  application,
  onClose,
  onDone,
}: {
  application: PayableApplication;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [date, setDate] = useState(application.appliedDate);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const what =
    application.targetKind === 'refund'
      ? `the refund of ${formatInr(application.amountPaise)} is reversed and the amount is available again`
      : `${formatInr(application.amountPaise)} comes off ${application.billNo}, which is owed again; ${application.sourceNo} has it to use again`;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await undoPayableApplication(application.id, date);
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Undo this?"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="undo-payable-form" className="primary" disabled={busy}>
            Undo
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>A journal records the undo: {what}.</p>
      <form id="undo-payable-form" className="stack" onSubmit={submit}>
        <label>
          Date of the undo
          <input
            type="date"
            required
            min={application.appliedDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}

/** Open bills with an amount box each (payment made form, apply dialog). */
export function OpenBillsTable({
  bills,
  typed,
  onType,
}: {
  bills: Array<
    Pick<Bill, 'id' | 'billNo' | 'billDate' | 'dueDate' | 'totalPaise' | 'balancePaise'>
  >;
  typed: Record<string, string>;
  onType: (billId: string, value: string) => void;
}): JSX.Element {
  return (
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Bill#</th>
          <th>Due date</th>
          <th className="num">Amount</th>
          <th className="num">Balance due</th>
          <th className="num">Payment ₹</th>
        </tr>
      </thead>
      <tbody>
        {bills.map((b) => (
          <tr key={b.id}>
            <td>{formatDate(b.billDate)}</td>
            <td>{b.billNo}</td>
            <td>{formatDate(b.dueDate)}</td>
            <td className="num">{formatInr(b.totalPaise)}</td>
            <td className="num">{formatInr(b.balancePaise)}</td>
            <td>
              <div className="alloc">
                <button
                  type="button"
                  className="link small"
                  onClick={() => onType(b.id, paiseToInput(b.balancePaise))}
                >
                  Pay in full
                </button>
                <input
                  aria-label={`Payment for ${b.billNo}`}
                  className="num"
                  inputMode="decimal"
                  value={typed[b.id] ?? ''}
                  onChange={(e) => onType(b.id, e.target.value)}
                />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Applies spare money (vendor advance or vendor credit) to the vendor's open bills. */
export function ApplyToBillsModal({
  title,
  vendorId,
  availablePaise,
  minDate,
  onApply,
  onClose,
}: {
  title: string;
  vendorId: string;
  availablePaise: number;
  minDate: string;
  onApply: (allocations: BillAllocation[], date: string) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const bills = useAsync(
    async () => openBills((await listBills(entity.id, { vendorId, pageSize: 500 })).items),
    `${entity.id}|${vendorId}|open-bills`,
  );
  const today = todayIso();
  const [date, setDate] = useState(today < minDate ? minDate : today);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const open = bills.data ?? [];
  const built = billAllocationsFrom(typed, open, availablePaise);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems = [...built.problems];
    if (!built.allocations.length) problems.push('Type an amount against at least one bill');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await onApply(built.allocations, date);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="apply-bills-form" className="primary" disabled={busy}>
            Apply {built.totalPaise ? formatInr(built.totalPaise) : ''}
          </button>
        </>
      }
    >
      <ErrorList errors={errors.length ? errors : bills.errors} />
      <p>
        Available: <strong>{formatInr(availablePaise)}</strong>. Type how much goes on each bill, or{' '}
        <button
          type="button"
          className="link"
          onClick={() =>
            setTyped(
              Object.fromEntries(
                Object.entries(autoAllocateBills(open, availablePaise)).map(([k, v]) => [
                  k,
                  paiseToInput(v),
                ]),
              ),
            )
          }
        >
          fill oldest first
        </button>
        .
      </p>
      <form id="apply-bills-form" className="stack" onSubmit={submit}>
        <label className="pair-even">
          Date
          <input
            type="date"
            required
            min={minDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {bills.loading && !bills.data && <Loading />}
        {bills.data && open.length === 0 && (
          <p className="muted">This vendor has no unpaid bills.</p>
        )}
        {open.length > 0 && (
          <OpenBillsTable
            bills={open}
            typed={typed}
            onType={(id, value) => setTyped((t) => ({ ...t, [id]: value }))}
          />
        )}
      </form>
    </Modal>
  );
}

/** "Delete this draft?" with one button; errors show in the dialog. */
export function ConfirmDeleteModal({
  what,
  onDelete,
  onClose,
}: {
  what: string;
  onDelete: () => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Delete this draft?"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary danger"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              onDelete().catch((error) => {
                setErrors(errorMessages(error));
                setBusy(false);
              });
            }}
          >
            Delete
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>The draft {what} is removed for good. Nothing was posted, so no journal changes.</p>
    </Modal>
  );
}
