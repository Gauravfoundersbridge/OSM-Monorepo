import { Link } from 'react-router-dom';
import type { Transfer } from '../../api/types';
import type { Column } from '../../components';
import { formatDateTime, formatPaise, formatQty } from '../page-utils';
import { formatDate, P9_LABELS } from '../p9-utils';
import { TransferStatus } from './TransfersKit';

/** Shared columns for STN lists. */
export function transferColumns(): Column<Transfer>[] {
  return [
    {
      key: 'stn_no',
      header: 'STN',
      render: (t) => (
        <>
          <Link to={`/warehouse/transfers/${t.id}`}>{t.stnNo}</Link>
          {t.challanNo && <div className="wms-muted">Challan {t.challanNo}</div>}
        </>
      ),
    },
    {
      key: 'route',
      header: 'From → to',
      render: (t) => (
        <>
          {t.fromLocationCode} → {t.toLocationCode}
          {t.toLocationKind === 'owned_not_controlled' && (
            <div className="wms-muted">Owned, not controlled</div>
          )}
        </>
      ),
    },
    {
      key: 'units',
      header: 'Lines · units',
      numeric: true,
      render: (t) => (
        <>
          {formatQty(t.lineCount)} · {formatQty(t.unitCount)}
          {t.valuePaise !== undefined && (
            <div className="wms-muted">{formatPaise(t.valuePaise)}</div>
          )}
        </>
      ),
    },
    {
      key: 'expected_arrival_on',
      header: 'Expected arrival',
      sortable: true,
      render: (t) => (
        <>
          {formatDate(t.expectedArrivalOn)}
          {t.dispatchedAt && (
            <div className="wms-muted">Dispatched {formatDateTime(t.dispatchedAt)}</div>
          )}
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <>
          <TransferStatus transfer={t} />
          {t.discrepancyUnits !== 0 && t.receivedAt && (
            <div className="wms-muted">{formatQty(t.discrepancyUnits)} unit(s) discrepancy</div>
          )}
          {t.resolution && <div className="wms-muted">{P9_LABELS[t.resolution]}</div>}
        </>
      ),
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (t) => (
        <>
          {formatDateTime(t.createdAt)}
          <div className="wms-muted">{t.createdByName ?? ''}</div>
        </>
      ),
    },
  ];
}
