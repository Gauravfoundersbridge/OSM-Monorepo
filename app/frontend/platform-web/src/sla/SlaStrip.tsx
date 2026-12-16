import { formatDate, formatDateTime, slaText } from '../orders/format';
import { Order } from '../orders/types';

const BEFORE_CONFIRM = ['received', 'pending_confirmation'];
const BEFORE_SHIP = [...BEFORE_CONFIRM, 'confirmed', 'on_hold', 'allocated', 'packed'];
const BEFORE_DELIVERY = [...BEFORE_SHIP, 'shipped'];

/** End of the promised day when the API sends a bare date. */
const promiseDeadline = (value: string | null | undefined) =>
  value && value.length === 10 ? `${value}T23:59:59` : value;

/**
 * SLA strip on the order record: process by / ship by / promise, each with a countdown while it
 * still applies. Red when the order is flagged breached or a live deadline has passed.
 */
export function SlaStrip({ order }: { order: Order }): JSX.Element {
  const items: {
    key: string;
    label: string;
    at: string | null | undefined;
    live: boolean;
    date?: boolean;
  }[] = [
    {
      key: 'process',
      label: 'Process by',
      at: order.processBy,
      live: BEFORE_CONFIRM.includes(order.status),
    },
    { key: 'ship', label: 'Ship by', at: order.shipBy, live: BEFORE_SHIP.includes(order.status) },
    {
      key: 'promise',
      label: 'Delivery promise',
      at: order.promiseDate,
      live: BEFORE_DELIVERY.includes(order.status),
      date: true,
    },
  ];
  const countdowns = items.map((item) =>
    item.live ? slaText(item.key === 'promise' ? promiseDeadline(item.at) : item.at) : null,
  );
  const breached = !!order.slaBreached || countdowns.some((c) => c?.late);
  return (
    <section
      className={`sla-strip${breached ? ' breached' : ''}`}
      aria-label="SLA"
      data-breached={breached || undefined}
    >
      <strong className="sla-title">{breached ? 'SLA breached' : 'SLA'}</strong>
      {items.map((item, i) => {
        const c = countdowns[i];
        return (
          <div key={item.key} className="sla-item">
            <span className="fact-label">{item.label}</span>
            <span>
              {item.date ? formatDate(item.at) : formatDateTime(item.at)}
              {c && <span className={c.late ? ' sla-late' : ' muted'}> · {c.text}</span>}
            </span>
          </div>
        );
      })}
    </section>
  );
}
