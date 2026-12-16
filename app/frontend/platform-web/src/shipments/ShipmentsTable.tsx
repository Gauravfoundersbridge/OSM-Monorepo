import { Link } from 'react-router-dom';
import { formatPaise } from '../orders/totals';
import { ShipmentListItem } from './types';
import { age, dateTime, kg, shortDate } from './format';
import { CourierMark, StatusChip } from './ui';

const MODE: Record<string, string> = { surface: 'Surface', air: 'Air', express: 'Express' };

/** §6.2 columns. Shared by the shipments list, tracking board, manifest and order record. */
export function ShipmentsTable({
  items,
  loading,
  selected,
  onToggle,
  onToggleAll,
  compact,
  extra,
}: {
  items: ShipmentListItem[];
  loading?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: () => void;
  compact?: boolean;
  extra?: (row: ShipmentListItem) => JSX.Element | null;
}): JSX.Element {
  const selectable = Boolean(selected && onToggle);
  const allSelected = selectable && items.length > 0 && items.every((s) => selected?.has(s.id));
  const cols = (selectable ? 1 : 0) + (compact ? 7 : 13) + (extra ? 1 : 0);
  return (
    <div className="table-wrap">
      <table className="orders-table ship-table">
        <thead>
          <tr>
            {selectable && (
              <th className="check">
                <input
                  type="checkbox"
                  aria-label="Select all shipments"
                  checked={allSelected}
                  disabled={!items.length}
                  onChange={onToggleAll}
                />
              </th>
            )}
            <th>AWB</th>
            <th>Order no</th>
            <th>Courier · mode</th>
            {!compact && <th>Ship-from</th>}
            <th>Destination</th>
            {!compact && <th className="num">Pkgs</th>}
            {!compact && <th className="num">Weight (decl / packed)</th>}
            <th>Payment</th>
            <th>Status</th>
            <th>Promised / expected</th>
            {!compact && <th>In status</th>}
            {!compact && <th className="num">Attempts</th>}
            {!compact && <th>Manifest</th>}
            {!compact && <th className="num">Exp. freight</th>}
            {extra && <th />}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }, (_, i) => (
              <tr key={`sk-${i}`}>
                <td colSpan={cols}>
                  <div className="skeleton" style={{ height: 18 }} />
                </td>
              </tr>
            ))}
          {items.map((s) => (
            <tr key={s.id} className={selected?.has(s.id) ? 'selected' : undefined}>
              {selectable && (
                <td className="check">
                  <input
                    type="checkbox"
                    aria-label={`Select ${s.awb ?? s.shipmentNo}`}
                    checked={selected?.has(s.id) ?? false}
                    onChange={() => onToggle?.(s.id)}
                  />
                </td>
              )}
              <td>
                <Link className="mono cell-main" to={`/orders/shipments/${s.id}`}>
                  {s.awb ?? s.shipmentNo}
                </Link>
                <div className="cell-sub">{s.awb ? s.shipmentNo : 'No AWB yet'}</div>
              </td>
              <td>
                <Link className="mono" to={`/orders/${s.orderId}`}>
                  {s.orderNo}
                </Link>
                {s.channel && <div className="cell-sub">{s.channel}</div>}
              </td>
              <td>
                <div className="courier-cell">
                  <CourierMark code={s.courierCode} label={s.courierLabel} />
                  <span>
                    <div className="cell-main">{s.courierLabel}</div>
                    <div className="cell-sub">
                      {MODE[s.mode] ?? s.mode}
                      {s.subCourier ? ` · ${s.subCourier}` : ''}
                    </div>
                  </span>
                </div>
              </td>
              {!compact && <td>{s.shipFromName ?? '—'}</td>}
              <td>
                <div>{s.destinationCity ?? '—'}</div>
                <div className="cell-sub">
                  {s.destinationPincode}
                  {s.destinationState ? ` · ${s.destinationState}` : ''}
                </div>
              </td>
              {!compact && <td className="num">{s.packageCount}</td>}
              {!compact && (
                <td className="num">
                  {kg(s.declaredWeightG)}
                  <div className={`cell-sub${s.weightVarianceFlag ? ' warn-text' : ''}`}>
                    {s.packedWeightG != null ? kg(s.packedWeightG) : 'not packed'}
                    {s.weightVarianceFlag ? ' ⚠' : ''}
                  </div>
                </td>
              )}
              <td>
                <span className={`badge ${s.paymentMode === 'cod' ? 'pay-cod' : 'pay-prepaid'}`}>
                  {s.paymentMode === 'cod' ? 'COD' : 'Prepaid'}
                </span>
                {s.paymentMode === 'cod' && (
                  <div className="cell-sub">{formatPaise(s.codAmountPaise)}</div>
                )}
              </td>
              <td>
                <StatusChip status={s.status} />
                <div className="cell-sub" title={s.lastEventLocation ?? undefined}>
                  {s.lastEventStatus ?? '—'}
                  {s.lastEventAt ? ` · ${dateTime(s.lastEventAt)}` : ''}
                </div>
                <div className="flags">
                  {s.isDelayed && <span className="flag warn">Delayed</span>}
                  {s.isStuck && <span className="flag bad">Stuck</span>}
                </div>
              </td>
              <td>
                <div>{shortDate(s.promisedDeliveryDate)}</div>
                <div className={`cell-sub${s.isDelayed ? ' warn-text' : ''}`}>
                  EDD {shortDate(s.expectedDeliveryDate)}
                </div>
              </td>
              {!compact && <td className="nowrap">{age(s.statusChangedAt)}</td>}
              {!compact && <td className="num">{s.attempts}</td>}
              {!compact && (
                <td>
                  {s.manifestId ? (
                    <Link className="mono" to={`/orders/shipments/manifests/${s.manifestId}`}>
                      {s.manifestNo ?? 'Manifest'}
                    </Link>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
              )}
              {!compact && <td className="num">{formatPaise(s.expectedTotalPaise)}</td>}
              {extra && <td>{extra(s)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
