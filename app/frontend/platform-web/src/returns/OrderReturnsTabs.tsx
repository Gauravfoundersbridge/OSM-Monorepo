import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { listOrderRefunds, listOrderReturns } from './api';
import {
  REFUND_REASON_LABELS,
  REFUND_SOURCE_LABELS,
  REFUND_STATUS_LABELS,
  RETURN_STATUS_LABELS,
  RefundRow,
  refundStatusTone,
  returnStatusTone,
} from './types';
import { humanise } from './format';

function useList<T>(load: () => Promise<T[]>, key: string) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    load()
      .then((value) => active && setRows(value))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
    // `key` stands for the loader's inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { rows, errors };
}

/** Order record → Returns tab (GET /orders/:id/returns). */
export function OrderReturnsTab({
  orderId,
  reloadKey = 0,
}: {
  orderId: string;
  reloadKey?: number;
}): JSX.Element {
  const { rows, errors } = useList(() => listOrderReturns(orderId), `${orderId}-${reloadKey}`);
  if (errors.length) return <ErrorList errors={errors} />;
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length)
    return (
      <div className="empty">
        <strong>No returns on this order</strong>
        Use &quot;Create return&quot; once the order is delivered.
      </div>
    );
  return (
    <div className="table-wrap">
      <table className="orders-table" aria-label="Order returns">
        <thead>
          <tr>
            <th>Return</th>
            <th>Requested</th>
            <th>Reason</th>
            <th className="num">Units</th>
            <th>Status</th>
            <th>Reverse AWB</th>
            <th className="num">Refund</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <Link className="mono" to={`/orders/returns/${r.id}`}>
                  {r.returnNo}
                </Link>
              </td>
              <td className="nowrap">{formatDateTime(r.requestedAt)}</td>
              <td>{r.reasonLabel ?? humanise(r.reasonCode)}</td>
              <td className="num">{r.unitCount}</td>
              <td>
                <span className={`flag ${returnStatusTone(r.status)}`}>
                  {RETURN_STATUS_LABELS[r.status] ?? humanise(r.status)}
                </span>
              </td>
              <td className="mono">{r.reverseAwb ?? '—'}</td>
              <td className="num">
                {r.refundAmountPaise != null
                  ? formatPaise(r.refundAmountPaise)
                  : r.refundProposalPaise != null
                    ? formatPaise(r.refundProposalPaise)
                    : '—'}
                {r.refundStatus && (
                  <div className="cell-sub">{REFUND_STATUS_LABELS[r.refundStatus]}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Order record → Refunds tab (GET /orders/:id/refunds). */
export function OrderRefundsTab({
  orderId,
  reloadKey = 0,
}: {
  orderId: string;
  reloadKey?: number;
}): JSX.Element {
  const { rows, errors } = useList<RefundRow>(
    () => listOrderRefunds(orderId),
    `${orderId}-${reloadKey}`,
  );
  if (errors.length) return <ErrorList errors={errors} />;
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length)
    return (
      <div className="empty">
        <strong>No refunds on this order</strong>
        Refunds come from returns, prepaid cancellations, or &quot;Issue refund&quot;.
      </div>
    );
  const refunded = rows
    .filter((r) => r.status === 'completed')
    .reduce((sum, r) => sum + r.amountPaise, 0);
  return (
    <>
      <p className="faint">Refunded so far: {formatPaise(refunded)}</p>
      <div className="table-wrap">
        <table className="orders-table" aria-label="Order refunds">
          <thead>
            <tr>
              <th>Refund</th>
              <th>Created</th>
              <th>Source</th>
              <th>Reason</th>
              <th>Return</th>
              <th className="num">Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link className="mono" to={`/orders/refunds/${r.id}`}>
                    {r.refundNo}
                  </Link>
                </td>
                <td className="nowrap">{formatDateTime(r.createdAt)}</td>
                <td>{REFUND_SOURCE_LABELS[r.source] ?? humanise(r.source)}</td>
                <td>{REFUND_REASON_LABELS[r.reason] ?? humanise(r.reason)}</td>
                <td>
                  {r.returnId ? (
                    <Link to={`/orders/returns/${r.returnId}`}>{r.returnNo}</Link>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="num">{formatPaise(r.amountPaise)}</td>
                <td>
                  <span className={`flag ${refundStatusTone(r.status)}`}>
                    {REFUND_STATUS_LABELS[r.status] ?? humanise(r.status)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
