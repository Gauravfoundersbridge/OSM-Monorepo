import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ReturnLookup, ReturnSourceKind } from '../../api/types';
import {
  useLazyReturnLookupQuery,
  useReturnReceiptsQuery,
  useStartReturnReceiptMutation,
} from '../../api/warehouseApi';
import { PageHeader, Select, TextInput, usePermission } from '../../components';
import { clientEventId } from '../inbound/inbound-utils';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { formatDate } from '../p9-utils';
import { RequireLocation } from '../RequireLocation';
import { ReturnsNav, SourceBadge } from './ReturnsKit';

/**
 * Receive return / RTO (spec §7.6): scan or type the AWB, order or OMS return id. A match opens
 * a receipt against the expected return; no match can be received as an unexpected return
 * (a desk exception that goes to quarantine). Items are added on the receipt record.
 */
export function ReceiveReturnPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Receive return / RTO"
        subtitle="Scan the AWB or order, then add what is in the parcel on the receipt."
        crumbs={[
          { label: 'Returns', to: '/warehouse/returns/expected' },
          { label: 'Receive return / RTO' },
        ]}
      />
      <ReturnsNav />
      <RequireLocation>{(locationId) => <ReceiveDesk locationId={locationId} />}</RequireLocation>
    </>
  );
}

function ReceiveDesk({ locationId }: { locationId: string }): JSX.Element {
  const navigate = useNavigate();
  const canReceive = usePermission('wms.returns.receive');
  const [code, setCode] = useState('');
  const [looked, setLooked] = useState<{ code: string; result: ReturnLookup } | null>(null);
  const [sourceKind, setSourceKind] = useState<ReturnSourceKind>('unexpected');
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [lookup, { isFetching }] = useLazyReturnLookupQuery();
  const [start, { isLoading: starting }] = useStartReturnReceiptMutation();
  const open = useReturnReceiptsQuery({
    location_id: locationId,
    status: 'open',
    page_size: 20,
    sort: 'created_at:desc',
  });

  const find = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    const result = await lookup({ locationId, code: typed });
    if (result.error) {
      setFailure((result.error as { message?: string }).message ?? 'Lookup failed');
      setLooked(null);
      return;
    }
    setFailure(null);
    setLooked(result.data ? { code: typed, result: result.data } : null);
  };

  const begin = async (): Promise<void> => {
    if (!looked) return;
    const expected = looked.result.expected;
    const result = await start(
      expected
        ? {
            locationId,
            expectedReturnId: expected.id,
            clientEventId: clientEventId('return-start'),
          }
        : {
            locationId,
            code: looked.code,
            awb: looked.code,
            sourceKind,
            notes: notes.trim() || undefined,
            clientEventId: clientEventId('return-start'),
          },
    );
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      navigate(`/warehouse/returns/receipts/${result.data.id}`);
  };

  const expected = looked?.result.expected ?? null;
  const receipt = looked?.result.receipt ?? null;

  return (
    <>
      <form className="wms-card" onSubmit={find} aria-label="Find return">
        <h2>Scan parcel</h2>
        <div className="wms-scan">
          <TextInput
            id="return-code"
            label="AWB, order or return id"
            autoFocus
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <span />
          <button type="submit" className="wms-btn primary" disabled={isFetching || !code.trim()}>
            Find
          </button>
        </div>
      </form>
      {failure && <ActionError message={failure} />}

      {looked && receipt && receipt.status === 'open' && (
        <div className="wms-banner" role="status">
          <strong>Receipt {receipt.receiptNo} is already open for this parcel.</strong>{' '}
          <Link to={`/warehouse/returns/receipts/${receipt.id}`}>Continue receiving</Link>
        </div>
      )}
      {looked && receipt && receipt.status !== 'open' && (
        <div className="wms-banner warn" role="status">
          <strong>Already received as {receipt.receiptNo}</strong> (
          <P9Status status={receipt.status} />
          ). <Link to={`/warehouse/returns/receipts/${receipt.id}`}>Open receipt</Link>
        </div>
      )}

      {looked && expected && !receipt && (
        <div className="wms-card" aria-label="Expected return">
          <h2>
            {expected.kind === 'rto' ? 'RTO' : 'Customer return'} for order{' '}
            {expected.orderNo ?? expected.orderId}
          </h2>
          <dl className="wms-dl">
            <dt>AWB</dt>
            <dd>{expected.awb ?? '—'}</dd>
            <dt>Expected on</dt>
            <dd>{formatDate(expected.expectedOn)}</dd>
            <dt>Reason</dt>
            <dd>{expected.reasonCode ?? '—'}</dd>
            <dt>Status</dt>
            <dd>
              <P9Status status={expected.status} />
            </dd>
          </dl>
          <table className="wms-table" aria-label="Expected items">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                <th className="num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {expected.lines.map((l, i) => (
                <tr key={l.orderLineId ?? `${l.skuId}-${i}`}>
                  <td>
                    {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                  </td>
                  <td>{l.batchNo ?? '—'}</td>
                  <td className="num">{formatQty(l.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {canReceive && expected.status === 'expected' && (
            <div className="wms-form-actions">
              <button
                type="button"
                className="wms-btn primary"
                disabled={starting}
                onClick={() => void begin()}
              >
                Start receipt
              </button>
            </div>
          )}
        </div>
      )}

      {looked && !expected && !receipt && (
        <div className="wms-card" aria-label="Unexpected return">
          <div className="wms-banner warn" role="status">
            <strong>No expected return matches “{looked.code}”.</strong> You can receive it as an
            exception: everything on it goes to quarantine for the desk to resolve.
          </div>
          {canReceive && (
            <>
              <div className="wms-form-grid">
                <Select
                  label="Treat as"
                  value={sourceKind}
                  options={[
                    { value: 'unexpected', label: 'Unexpected (unknown)' },
                    { value: 'return', label: 'Customer return' },
                    { value: 'rto', label: 'RTO' },
                  ]}
                  onChange={(e) => setSourceKind(e.target.value as ReturnSourceKind)}
                />
                <TextInput
                  label="Notes (optional)"
                  value={notes}
                  maxLength={500}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
              <div className="wms-form-actions">
                <button
                  type="button"
                  className="wms-btn danger"
                  disabled={starting}
                  onClick={() => void begin()}
                >
                  Receive as exception
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="wms-card">
        <h2>Open receipts</h2>
        {(open.data?.data.length ?? 0) === 0 ? (
          <p className="wms-muted">No receipts are being received right now.</p>
        ) : (
          <table className="wms-table" aria-label="Open receipts">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Kind</th>
                <th>AWB / order</th>
                <th className="num">Units</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {open.data!.data.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link to={`/warehouse/returns/receipts/${r.id}`}>{r.receiptNo}</Link>
                  </td>
                  <td>
                    <SourceBadge kind={r.sourceKind} />
                  </td>
                  <td>
                    {r.awb ?? '—'}
                    <div className="wms-muted">{r.orderId ?? ''}</div>
                  </td>
                  <td className="num">{formatQty(r.unitCount)}</td>
                  <td>{formatDateTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
