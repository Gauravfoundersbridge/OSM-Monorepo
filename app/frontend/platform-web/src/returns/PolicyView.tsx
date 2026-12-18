import { formatDate } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { refusalText } from './format';
import { PolicyLine, RefundProposal } from './types';

/** Refund proposal: paid − discount share − reverse shipping − restocking (capped). */
export function ProposalBreakdown({
  proposal,
  label = 'Refund proposal',
}: {
  proposal: RefundProposal;
  label?: string;
}): JSX.Element {
  const minus = (paise: number) => (paise ? `− ${formatPaise(paise)}` : formatPaise(0));
  return (
    <table className="breakdown" aria-label="Refund proposal breakdown">
      <tbody>
        <tr>
          <td>Paid for these units</td>
          <td className="num">{formatPaise(proposal.paidPaise)}</td>
        </tr>
        <tr>
          <td>Order discount share</td>
          <td className="num">{minus(proposal.orderDiscountSharePaise)}</td>
        </tr>
        <tr>
          <td>Reverse shipping deduction</td>
          <td className="num">{minus(proposal.reverseShippingDeductionPaise)}</td>
        </tr>
        <tr>
          <td>Restocking fee</td>
          <td className="num">{minus(proposal.restockingPaise)}</td>
        </tr>
        {proposal.cappedByPaise > 0 && (
          <tr>
            <td>Capped (already refunded on this order)</td>
            <td className="num">{minus(proposal.cappedByPaise)}</td>
          </tr>
        )}
        <tr className="total">
          <td>{label}</td>
          <td className="num">{formatPaise(proposal.refundPaise)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** Per-line policy result: eligible or the refusal reasons, window end and refund. */
export function PolicyLines({ lines }: { lines: PolicyLine[] }): JSX.Element {
  return (
    <div className="table-wrap">
      <table className="orders-table" aria-label="Policy per line">
        <thead>
          <tr>
            <th>SKU</th>
            <th className="num">Qty</th>
            <th className="num">Returnable</th>
            <th>Window ends</th>
            <th>Policy</th>
            <th className="num">Refund</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.orderLineId}>
              <td className="mono">{l.sku}</td>
              <td className="num">{l.qty}</td>
              <td className="num">{l.returnableQty}</td>
              <td className="nowrap">{formatDate(l.windowEndsAt)}</td>
              <td>
                {l.eligible ? (
                  <span className="flag good">Eligible</span>
                ) : (
                  <>
                    <span className="flag critical">Not eligible</span>
                    {refusalText(l).map((t) => (
                      <div key={t} className="refusal">
                        {t}
                      </div>
                    ))}
                  </>
                )}
              </td>
              <td className="num">{formatPaise(l.refundPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
