import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../orders/api';
import { isSampleId } from '../orders/sampleOrders';
import { OrderDetail } from '../orders/types';
import { quoteRates } from './api';
import { courierOptionsRequest, highlights } from './data';
import { QuotesTable } from './RateCalculator';
import { sampleDataEnabled, sampleRates } from './sampleCouriers';
import { RateQuote, RateRequest, RatesResponse } from './types';
import { CreateShipmentDialog } from '../shipments/CreateShipmentDialog';

/** Courier quotes on the order record (§8.5) with ClickPost-style "Ship" per courier (P3). */
const SHIPPABLE = ['confirmed', 'allocated', 'packed'];

export function CourierOptionsCard({ order }: { order: OrderDetail }): JSX.Element {
  const [data, setData] = useState<RatesResponse | null>(null);
  const [shipWith, setShipWith] = useState<RateQuote | null>(null);
  const canShip = SHIPPABLE.includes(order.status) && !isSampleId(order.id) && !data?.sample;
  const [errors, setErrors] = useState<string[]>([]);
  const request = courierOptionsRequest(order);
  const key = JSON.stringify(request);

  useEffect(() => {
    let active = true;
    const req = JSON.parse(key) as RateRequest;
    setErrors([]);
    const load = isSampleId(order.id)
      ? Promise.resolve(sampleRates(req))
      : quoteRates(req)
          .then((r) => (r.quotes.length === 0 && sampleDataEnabled() ? sampleRates(req) : r))
          .catch((error: unknown) => {
            if (sampleDataEnabled()) return sampleRates(req);
            throw error;
          });
    load
      .then((r) => active && setData(r))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [key, order.id]);

  const { cheapest, fastest } = highlights(data?.quotes ?? []);

  return (
    <section className="courier-options" aria-label="Courier options">
      <div className="card-head">
        <div>
          <h2>Courier options</h2>
          <span className="card-sub">
            To {request.toPincode} · {(request.weightG / 1000).toLocaleString('en-IN')} kg
            {order.weightEstimateG ? '' : ' (default estimate)'} ·{' '}
            {request.paymentMode === 'cod' ? 'COD' : 'Prepaid'}.
            {canShip ? ' Pick a courier and press Ship.' : ' Confirm the order to ship it.'}
          </span>
        </div>
        <Link className="button" to="/orders/couriers/rate-calculator">
          Rate calculator
        </Link>
      </div>
      {data?.sample && (
        <p className="sample-banner" role="note">
          <strong>Sample data.</strong> Quotes come from sample rate cards.
        </p>
      )}
      {errors.length > 0 && (
        <p className="faint">Could not load courier quotes: {errors.join(' ')}</p>
      )}
      {!data && errors.length === 0 && <p className="faint">Loading quotes…</p>}
      {data &&
        (data.quotes.length === 0 ? (
          <p className="faint">No courier account has an active rate card for this lane yet.</p>
        ) : (
          <QuotesTable
            quotes={data.quotes.slice(0, 8)}
            cheapest={cheapest}
            fastest={fastest}
            compact
            action={(q) =>
              q.serviceable ? (
                <button
                  type="button"
                  className="primary small"
                  disabled={!canShip}
                  title={canShip ? undefined : 'Only confirmed orders can be shipped'}
                  onClick={() => setShipWith(q)}
                >
                  Ship
                </button>
              ) : null
            }
          />
        ))}
      {shipWith && (
        <CreateShipmentDialog order={order} quote={shipWith} onClose={() => setShipWith(null)} />
      )}
    </section>
  );
}
