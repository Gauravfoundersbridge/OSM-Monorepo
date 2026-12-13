import { useEffect, useMemo, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { isSampleId } from '../orders/sampleOrders';
import { formatPaise } from '../orders/totals';
import { OrderDetail } from '../orders/types';
import { Dialog } from '../shipments/ui';
import { assignCourier, deallocateOrder, getAllocationOptions, splitOrder } from './api';
import {
  orSample,
  sampleAllocationOptions,
  sampleRecordAllocation,
  sampleReleaseAllocation,
} from './sampleAllocation';
import { AllocationOptions, SplitResult } from './types';

/** Deallocate: releases reservations and puts the order back to Confirmed. */
export function DeallocateDialog({
  order,
  onClose,
  onDone,
}: {
  order: OrderDetail;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setErrors([]);
    try {
      if (isSampleId(order.id)) sampleReleaseAllocation(order.id);
      else await deallocateOrder(order.id, reason.trim());
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Deallocate order ${order.orderNo}`} onClose={onClose}>
      <p className="muted">
        Reserved stock is released and the order goes back to Ready to allocate.
      </p>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <label>
        Reason
        <textarea
          autoFocus
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="danger solid"
          disabled={!reason.trim() || busy}
          onClick={() => void submit()}
        >
          {busy ? 'Working…' : 'Deallocate'}
        </button>
      </div>
    </Dialog>
  );
}

/** Assign courier on an allocated or packed order; a non-recommended courier needs a reason. */
export function AssignCourierDialog({
  order,
  onClose,
  onDone,
}: {
  order: OrderDetail;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [options, setOptions] = useState<AllocationOptions | null>(null);
  const [sample, setSample] = useState(false);
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const load = isSampleId(order.id)
      ? Promise.resolve({ value: sampleAllocationOptions(order), sample: true })
      : orSample(
          () => getAllocationOptions(order.id),
          () => sampleAllocationOptions(order),
        );
    load
      .then(({ value, sample: s }) => {
        if (!active) return;
        setOptions(value);
        setSample(s);
        setChoice(`${value.decision.courierAccountId ?? ''}|${value.decision.mode ?? ''}`);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [order]);

  const recommended = options
    ? `${options.decision.courierAccountId ?? ''}|${options.decision.mode ?? ''}`
    : '';
  const override = !!options && choice !== recommended;
  const [courierAccountId, mode] = choice.split('|');

  async function submit() {
    if (!options || !courierAccountId) return;
    setBusy(true);
    setErrors([]);
    const body = { courierAccountId, mode, reason: override ? reason.trim() : undefined };
    try {
      if (sample)
        sampleRecordAllocation(options, { ...body, locationId: options.decision.locationId ?? '' });
      else await assignCourier(order.id, body);
      onDone();
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Assign courier to ${order.orderNo}`} onClose={onClose}>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!options && errors.length === 0 && <p className="muted">Loading couriers…</p>}
      {options && (
        <>
          <label>
            Courier and mode
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              {options.couriers
                .filter((c) => c.serviceable && c.withinLimits && !c.blockedByRule)
                .map((c) => (
                  <option
                    key={`${c.courierAccountId}|${c.mode}`}
                    value={`${c.courierAccountId}|${c.mode}`}
                  >
                    {c.courierName} · {c.mode}
                    {c.costPaise != null ? ` · ${formatPaise(c.costPaise)}` : ''}
                    {c.tatDays != null ? ` · ${c.tatDays} d` : ''}
                    {c.recommended ? ' (recommended)' : ''}
                  </option>
                ))}
            </select>
          </label>
          {override && (
            <label>
              Reason for not using the recommended courier
              <textarea
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!options || !courierAccountId || busy || (override && !reason.trim())}
          onClick={() => void submit()}
        >
          {busy ? 'Working…' : 'Assign courier'}
        </button>
      </div>
    </Dialog>
  );
}

/** Units per line still open (ordered − cancelled − shipped). */
const openQty = (line: NonNullable<OrderDetail['lines']>[number]) =>
  Math.max(0, line.qtyOrdered - line.qtyCancelled - line.qtyShipped);

/**
 * Split into child orders: each group becomes `<order no>-1`, `-2`, …; every open unit must be
 * in exactly one group, and at least two groups must have units.
 */
export function SplitDialog({
  order,
  onClose,
  onDone,
}: {
  order: OrderDetail;
  onClose: () => void;
  onDone: (result: SplitResult) => void;
}): JSX.Element {
  const lines = useMemo(() => (order.lines ?? []).filter((l) => openQty(l) > 0), [order]);
  const [groupCount, setGroupCount] = useState(2);
  // qty[lineId][group] — starts with everything in group 1 except the last line in group 2.
  const [qty, setQty] = useState<Record<string, number[]>>(() =>
    Object.fromEntries(
      lines.map((l, i) => {
        const q = openQty(l);
        const toSecond = lines.length > 1 ? (i === lines.length - 1 ? q : 0) : Math.floor(q / 2);
        return [l.id, [q - toSecond, toSecond]];
      }),
    ),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const setCell = (lineId: string, group: number, value: number) =>
    setQty((current) => {
      const row = [...(current[lineId] ?? [])];
      row[group] = Math.max(0, Math.floor(value || 0));
      return { ...current, [lineId]: row };
    });

  const problems: string[] = [];
  for (const l of lines) {
    const sum = Array.from({ length: groupCount }, (_, g) => qty[l.id]?.[g] ?? 0).reduce(
      (a, b) => a + b,
      0,
    );
    if (sum !== openQty(l))
      problems.push(`${l.sku}: ${sum} of ${openQty(l)} open units placed in groups.`);
  }
  const nonEmpty = Array.from({ length: groupCount }, (_, g) =>
    lines.some((l) => (qty[l.id]?.[g] ?? 0) > 0),
  ).filter(Boolean).length;
  if (nonEmpty < 2) problems.push('At least two groups need units.');

  async function submit() {
    const groups = Array.from({ length: groupCount }, (_, g) => ({
      lines: lines
        .map((l) => ({ orderLineId: l.id, qty: qty[l.id]?.[g] ?? 0 }))
        .filter((x) => x.qty > 0),
    })).filter((g) => g.lines.length > 0);
    setBusy(true);
    setErrors([]);
    try {
      const result = isSampleId(order.id)
        ? {
            parentId: order.id,
            children: groups.map((_, i) => ({
              id: order.id,
              orderNo: `${order.orderNo}-${i + 1}`,
            })),
          }
        : await splitOrder(order.id, { groups });
      onDone(result);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Split order ${order.orderNo}`} onClose={onClose} wide>
      <p className="muted">
        Each group becomes a child order ({order.orderNo}-1, -2, …) with the same customer, address
        and payment; amounts and COD are pro-rated by line value. The parent is kept for the record
        and can no longer be allocated or shipped.
      </p>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="table-wrap">
        <table aria-label="Split groups">
          <thead>
            <tr>
              <th>SKU</th>
              <th className="num">Open units</th>
              {Array.from({ length: groupCount }, (_, g) => (
                <th key={g} className="num">
                  Group {g + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>
                  <span className="mono">{l.sku}</span>
                  <div className="cell-sub">{l.titleSnapshot}</div>
                </td>
                <td className="num">{openQty(l)}</td>
                {Array.from({ length: groupCount }, (_, g) => (
                  <td key={g} className="num">
                    <input
                      type="number"
                      min={0}
                      max={openQty(l)}
                      className="qty-input"
                      aria-label={`${l.sku} units in group ${g + 1}`}
                      value={qty[l.id]?.[g] ?? 0}
                      onChange={(e) => setCell(l.id, g, Number(e.target.value))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <span>
          <button
            type="button"
            className="ghost"
            disabled={groupCount >= 5}
            onClick={() => setGroupCount((n) => n + 1)}
          >
            + Add group
          </button>
          <button
            type="button"
            className="ghost"
            disabled={groupCount <= 2}
            onClick={() => setGroupCount((n) => n - 1)}
          >
            Remove last group
          </button>
        </span>
      </div>
      {problems.length > 0 && (
        <ul className="muted" aria-label="Split checks">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={problems.length > 0 || busy}
          onClick={() => void submit()}
        >
          {busy ? 'Splitting…' : `Split into ${nonEmpty} orders`}
        </button>
      </div>
    </Dialog>
  );
}
