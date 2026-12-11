import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../orders/api';
import { OrderDetail } from '../orders/types';
import { listShipments } from './api';
import { ShipmentListItem } from './types';
import { dateTime, shortDate } from './format';
import { CourierMark, ShipmentStepper, StatusChip } from './ui';

/** Shipment cards on the order record (§5.2 Shipments tab). */
export function OrderShipments({ order }: { order: OrderDetail }): JSX.Element {
  const [items, setItems] = useState<ShipmentListItem[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    listShipments({ q: order.orderNo, limit: 20 })
      .then((page) => active && setItems(page.items.filter((s) => s.orderId === order.id)))
      .catch((e: unknown) => active && setError(errorMessages(e).join(' ')));
    return () => {
      active = false;
    };
  }, [order.id, order.orderNo]);

  if (error) return <p className="faint">Could not load shipments: {error}</p>;
  if (!items) return <p className="faint">Loading shipments…</p>;
  if (!items.length)
    return (
      <div className="empty">
        <strong>No shipments yet</strong>Pick a courier under Courier options on the Overview tab
        and press Ship.
      </div>
    );
  return (
    <div className="shipment-cards">
      {items.map((s) => (
        <article key={s.id} className="shipment-card">
          <div className="card-head">
            <div className="courier-cell">
              <CourierMark code={s.courierCode} label={s.courierLabel} />
              <div>
                <Link className="mono cell-main" to={`/orders/shipments/${s.id}`}>
                  {s.awb ?? s.shipmentNo}
                </Link>
                <div className="cell-sub">
                  {s.courierLabel} · {s.mode} · {s.packageCount} pkg
                </div>
              </div>
            </div>
            <StatusChip status={s.status} />
          </div>
          <ShipmentStepper status={s.status} attempts={s.attempts} />
          <p className="faint">
            {s.lastEventStatus ?? 'No scans yet'}
            {s.lastEventAt ? ` · ${dateTime(s.lastEventAt)}` : ''} · EDD{' '}
            {shortDate(s.expectedDeliveryDate)}
          </p>
        </article>
      ))}
    </div>
  );
}
