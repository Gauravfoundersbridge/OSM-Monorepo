import './returns.css';
import { Component, ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatPaise } from '../orders/totals';
import { getRefundSummary, getReturnSummary } from './api';
import { RefundSummary, ReturnSummary } from './types';

/** Never lets a rendering problem in the card take the dashboard down with it. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Card() {
  const [returns, setReturns] = useState<ReturnSummary | null>(null);
  const [refunds, setRefunds] = useState<RefundSummary | null>(null);
  useEffect(() => {
    let active = true;
    getReturnSummary()
      .then((s) => active && setReturns(s))
      .catch(() => undefined);
    getRefundSummary()
      .then((s) => active && setRefunds(s))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  if (!returns && !refunds) return null;
  const pending = refunds?.pending_approval ?? { count: 0, amountPaise: 0 };
  return (
    <section className="card ndr-age-card returns-card" aria-label="Returns and refunds">
      <div className="card-head">
        <h2>Returns and refunds</h2>
        <span>
          <Link to="/orders/returns">Returns</Link> · <Link to="/orders/refunds">Refunds</Link>
        </span>
      </div>
      <div className="row">
        {returns && (
          <>
            <Link
              to="/orders/returns?tab=requested"
              className={returns.pendingApproval ? 'danger' : undefined}
            >
              <b>{returns.pendingApproval}</b> returns pending approval
            </Link>
            <Link to="/orders/returns?tab=in_transit">
              <b>{returns.pendingReceipt}</b> pending receipt
            </Link>
            <Link to="/orders/returns?tab=received">
              <b>{returns.pendingQc}</b> pending QC
            </Link>
          </>
        )}
        {refunds && (
          <Link to="/orders/refunds" className={pending.count ? 'danger' : undefined}>
            <b>{pending.count}</b> refunds pending approval
            {pending.amountPaise ? ` (${formatPaise(pending.amountPaise)})` : ''}
          </Link>
        )}
      </div>
    </section>
  );
}

/** Control tower card: returns pending approval / receipt and refunds pending. */
export function ReturnsCard(): JSX.Element {
  return (
    <Guard>
      <Card />
    </Guard>
  );
}
