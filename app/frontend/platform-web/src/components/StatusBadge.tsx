import { OrderStatus, STATUS_LABELS } from '../orders/types';

export function StatusBadge({ status }: { status: OrderStatus }): JSX.Element {
  return <span className={`badge ${status}`}>{STATUS_LABELS[status] ?? status}</span>;
}
