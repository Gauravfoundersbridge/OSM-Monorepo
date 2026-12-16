import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDateTime } from '../orders/format';
import { listShipmentNdrCases } from './api';
import { CONTACT_STATUS_LABELS, NDR_TAB_LABELS, NdrCaseRecord, reasonLabel } from './types';

/** NDR cases of one shipment for the shipment record's NDR tab (§6.3). Quiet when unavailable. */
export function ShipmentNdrCases({ shipmentId }: { shipmentId: string }): JSX.Element | null {
  const [cases, setCases] = useState<NdrCaseRecord[] | null>(null);
  useEffect(() => {
    let active = true;
    listShipmentNdrCases(shipmentId)
      .then((rows) => active && setCases(rows))
      .catch(() => active && setCases([]));
    return () => {
      active = false;
    };
  }, [shipmentId]);
  if (!cases?.length) return null;
  return (
    <div className="table-wrap">
      <table className="orders-table" aria-label="NDR cases">
        <thead>
          <tr>
            <th>NDR case</th>
            <th>Status</th>
            <th>Attempts</th>
            <th>Reason</th>
            <th>Customer</th>
            <th>Raised</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.id}>
              <td>
                <Link to={`/orders/ndr/${c.id}`}>Open NDR record</Link>
              </td>
              <td>{NDR_TAB_LABELS[c.status] ?? c.status}</td>
              <td className="num">{c.attemptNo}</td>
              <td>{reasonLabel(c.reasonCode, c.reasonLabel)}</td>
              <td>{CONTACT_STATUS_LABELS[c.contactStatus] ?? c.contactStatus ?? '—'}</td>
              <td className="nowrap">{formatDateTime(c.raisedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
