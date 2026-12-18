import './returns.css';
import { useEffect, useMemo, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { OrderDetail } from '../orders/types';
import { checkReturnPolicy, createReturn } from './api';
import { refusalText } from './format';
import { ProposalBreakdown } from './PolicyView';
import {
  PolicyCheck,
  RETURN_REASONS,
  RETURN_REASON_LABELS,
  ReturnReason,
  ReturnRecord,
} from './types';
import { Dialog } from './ui';

/**
 * Create return from the order record (§7.2 desk return): pick lines and quantities, reason
 * and comment; the policy is checked live and the refund proposal shown before submitting.
 */
export function CreateReturnDialog({
  order,
  onClose,
  onCreated,
}: {
  order: OrderDetail;
  onClose: () => void;
  onCreated: (created: ReturnRecord) => void;
}): JSX.Element {
  const lines = order.lines ?? [];
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason>('size');
  const [comment, setComment] = useState('');
  const [override, setOverride] = useState(false);
  const [overrideNote, setOverrideNote] = useState('');
  const [check, setCheck] = useState<PolicyCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErrors, setCheckErrors] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const picked = useMemo(
    () =>
      Object.entries(qty)
        .filter(([, n]) => n > 0)
        .map(([orderLineId, n]) => ({ orderLineId, qty: n })),
    [qty],
  );
  const pickedKey = picked.map((p) => `${p.orderLineId}:${p.qty}`).join(',');

  // Live policy check (debounced) on every change of lines, qty or reason.
  useEffect(() => {
    let active = true;
    setCheckErrors([]);
    const timer = setTimeout(
      () => {
        setChecking(true);
        checkReturnPolicy({ orderId: order.id, lines: picked, reason })
          .then((value) => active && setCheck(value))
          .catch((error: unknown) => active && setCheckErrors(errorMessages(error)))
          .finally(() => active && setChecking(false));
      },
      picked.length ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // pickedKey stands for `picked`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, pickedKey, reason]);

  const returnable = (lineId: string, fallback: number) =>
    check?.orderLines.find((l) => l.orderLineId === lineId)?.returnableQty ?? fallback;
  const lineResult = (lineId: string) => check?.lines.find((l) => l.orderLineId === lineId);

  const eligible = !!check && picked.length > 0 && check.eligible;
  const needsOverride = !!check && picked.length > 0 && !check.eligible;
  const canSubmit =
    picked.length > 0 &&
    !checking &&
    !!check &&
    (eligible || (override && overrideNote.trim().length >= 3));

  async function submit() {
    setBusy(true);
    setErrors([]);
    try {
      const created = await createReturn({
        orderId: order.id,
        source: 'desk',
        reasonCode: reason,
        comment: comment.trim() || undefined,
        items: picked,
        ...(needsOverride ? { overridePolicy: true, overrideNote: overrideNote.trim() } : {}),
      });
      onCreated(created);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      wide
      title={`Create return — ${order.orderNo}`}
      confirmLabel={needsOverride ? 'Create with override' : 'Create return'}
      busy={busy}
      disabled={!canSubmit}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="table-wrap lines-pick">
        <table className="orders-table" aria-label="Lines to return">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              <th className="num">Delivered</th>
              <th className="num">Returnable</th>
              <th className="num">Return qty</th>
              <th>Policy</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const max = returnable(l.id, Math.max(0, l.qtyDelivered - l.qtyReturned));
              const result = lineResult(l.id);
              const deliveredAt = check?.orderLines.find(
                (o) => o.orderLineId === l.id,
              )?.deliveredAt;
              return (
                <tr key={l.id}>
                  <td className="mono">{l.sku}</td>
                  <td>
                    {l.titleSnapshot}
                    {deliveredAt && (
                      <div className="cell-sub">Delivered {formatDate(deliveredAt)}</div>
                    )}
                  </td>
                  <td className="num">{l.qtyDelivered}</td>
                  <td className="num">{max}</td>
                  <td className="num">
                    <input
                      type="number"
                      aria-label={`Return qty for ${l.sku}`}
                      min={0}
                      max={max}
                      disabled={max <= 0}
                      value={qty[l.id] ?? 0}
                      onChange={(e) =>
                        setQty({
                          ...qty,
                          [l.id]: Math.max(
                            0,
                            Math.min(max, Math.floor(Number(e.target.value) || 0)),
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    {!result ? (
                      <span className="faint">{max <= 0 ? 'Nothing to return' : '—'}</span>
                    ) : result.eligible ? (
                      <span className="flag good">Eligible</span>
                    ) : (
                      <>
                        <span className="flag critical">Not eligible</span>
                        {refusalText(result).map((t) => (
                          <div key={t} className="refusal">
                            {t}
                          </div>
                        ))}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label>
        Reason
        <select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)}>
          {RETURN_REASONS.map((r) => (
            <option key={r} value={r}>
              {RETURN_REASON_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Customer comment (optional)
        <textarea
          rows={2}
          maxLength={2000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>

      {checkErrors.length > 0 && <ErrorList errors={checkErrors} />}
      {picked.length === 0 && <p className="muted">Pick at least one unit to return.</p>}
      {picked.length > 0 && checking && <p className="muted">Checking the return policy…</p>}
      {picked.length > 0 && check && !checking && (
        <section aria-label="Policy result">
          <p>
            {check.eligible ? (
              <span className="flag good">Within the return policy</span>
            ) : (
              <span className="flag critical">Does not pass the return policy</span>
            )}{' '}
            <span className="faint">
              Window {check.windowDays} days
              {check.reasonAllowed ? '' : ' · this reason is not allowed'}
            </span>
          </p>
          <ProposalBreakdown proposal={check.proposal} />
        </section>
      )}
      {needsOverride && !checking && (
        <fieldset className="rule-section">
          <legend>Override policy</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={override}
              onChange={(e) => setOverride(e.target.checked)}
            />
            Accept this return anyway (logged on the return with your note)
          </label>
          {override && (
            <label>
              Override note
              <textarea
                rows={2}
                maxLength={1000}
                placeholder="Why is this return accepted outside the policy?"
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
              />
            </label>
          )}
        </fieldset>
      )}
    </Dialog>
  );
}
