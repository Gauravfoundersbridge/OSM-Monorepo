import { Link } from 'react-router-dom';
import { formatPaise } from '../orders/totals';
import { SimulationResult } from './types';

/** Simulation result (§16.12): what the rule set would have changed on the last 30 days. */
export function SimulationPanel({
  result,
  draft,
  onClose,
}: {
  result: SimulationResult;
  draft: boolean;
  onClose: () => void;
}): JSX.Element {
  const s = result.summary;
  const saving = s.deltaPaise < 0;
  const changedRows = result.rows.filter((r) => r.changed);
  return (
    <section className="card simulation" aria-label="Simulation result">
      <div className="card-head">
        <div>
          <h2>Simulation · last 30 days</h2>
          <span className="card-sub">
            {draft ? 'Draft rule set' : 'Current rules'} replayed on orders with a destination.
            Nothing is changed.
          </span>
        </div>
        <button type="button" className="ghost" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="rate-tiles">
        <div className="rate-tile">
          <span className="stat-label">Orders replayed</span>
          <span className="rate-value">{s.orders.toLocaleString('en-IN')}</span>
        </div>
        <div className="rate-tile">
          <span className="stat-label">Courier would change</span>
          <span className="rate-value">
            {s.changed.toLocaleString('en-IN')}
            {s.orders ? (
              <small className="muted"> ({Math.round((s.changed / s.orders) * 100)}%)</small>
            ) : null}
          </span>
        </div>
        <div className="rate-tile">
          <span className="stat-label">Current freight</span>
          <span className="rate-value">{formatPaise(s.currentCostPaise)}</span>
        </div>
        <div className="rate-tile">
          <span className="stat-label">Simulated freight</span>
          <span className="rate-value">{formatPaise(s.simulatedCostPaise)}</span>
        </div>
        <div className={`rate-tile${saving ? ' good' : ''}`}>
          <span className="stat-label">Difference</span>
          <span className={`rate-value${saving ? '' : s.deltaPaise > 0 ? ' danger' : ''}`}>
            {s.deltaPaise > 0 ? '+' : s.deltaPaise < 0 ? '−' : ''}
            {formatPaise(Math.abs(s.deltaPaise))}
            <small className="muted"> {saving ? 'saved' : s.deltaPaise > 0 ? 'more' : ''}</small>
          </span>
        </div>
      </div>

      <h3>Orders per courier</h3>
      <div className="table-wrap">
        <table aria-label="Orders per courier">
          <thead>
            <tr>
              <th>Courier</th>
              <th className="num">Current</th>
              <th className="num">Simulated</th>
              <th className="num">Change</th>
            </tr>
          </thead>
          <tbody>
            {s.byCourier.map((c) => {
              const diff = c.simulated - c.current;
              return (
                <tr key={c.courierAccountId}>
                  <td>{c.name}</td>
                  <td className="num">{c.current}</td>
                  <td className="num">{c.simulated}</td>
                  <td className="num">{diff > 0 ? `+${diff}` : diff}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3>Changed orders{changedRows.length >= 500 ? ' (first 500)' : ''}</h3>
      {changedRows.length === 0 ? (
        <p className="muted">No order would get a different courier.</p>
      ) : (
        <div className="table-wrap">
          <table aria-label="Changed orders">
            <thead>
              <tr>
                <th>Order</th>
                <th>Current courier</th>
                <th className="num">Cost</th>
                <th>Simulated courier</th>
                <th className="num">Cost</th>
                <th>Rule</th>
              </tr>
            </thead>
            <tbody>
              {changedRows.map((r) => (
                <tr key={r.orderId}>
                  <td>
                    <Link className="mono" to={`/orders/${r.orderId}`}>
                      {r.orderNo}
                    </Link>
                  </td>
                  <td>{r.currentCourierName ?? '—'}</td>
                  <td className="num">
                    {r.currentCostPaise == null ? '—' : formatPaise(r.currentCostPaise)}
                  </td>
                  <td>{r.simulatedCourierName ?? '—'}</td>
                  <td className="num">
                    {r.simulatedCostPaise == null ? '—' : formatPaise(r.simulatedCostPaise)}
                  </td>
                  <td className="muted">{r.ruleName ?? 'Balanced (no rule)'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
