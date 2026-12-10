import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import { getReceive, voidReceive } from '../purchasesApi';

/** One goods receipt: what came in, at what cost, and how much is billed. */
export function ReceiveDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getReceive(id), id);
  const [voiding, setVoiding] = useState(false);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const r = data.data;
  const billed = r.lines.some((l) => l.billedQuantity > 0);

  return (
    <>
      <PageHeader
        title={
          <>
            {r.receiveNo}{' '}
            {r.status === 'void' ? (
              <Badge tone="neutral">Void</Badge>
            ) : billed ? (
              <Badge tone="success">Billed</Badge>
            ) : (
              <Badge tone="warning">Waiting for a bill</Badge>
            )}
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/vendors/${r.vendorId}`}>{r.vendorName}</Link> ·{' '}
            {formatDate(r.receiveDate)}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/purchase-receives">
              Back
            </Link>
            {r.status === 'posted' && !billed && (
              <button type="button" className="danger" onClick={() => setVoiding(true)}>
                Void
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={data.errors} />
      {r.status === 'void' && (
        <p className="notice warning">Voided: {r.voidReason}. Its journal was reversed.</p>
      )}
      <section className="card details">
        <dl>
          {r.purchaseOrderId && (
            <>
              <dt>Purchase order</dt>
              <dd>
                <Link to={`/accounting/purchase-orders/${r.purchaseOrderId}`}>
                  {r.purchaseOrderNo}
                </Link>
              </dd>
            </>
          )}
          <dt>Recorded from</dt>
          <dd>
            {r.source === 'wms'
              ? 'Warehouse (WMS)'
              : r.source === 'import'
                ? 'Import'
                : 'Entered here'}
            {r.externalId && <span className="muted small"> · {r.externalId}</span>}
          </dd>
          <dt>Journal</dt>
          <dd>
            <Link to={`/accounting/journals/${r.journalId}`}>{r.journalNo}</Link>
          </dd>
          {r.notes && (
            <>
              <dt>Notes</dt>
              <dd>{r.notes}</dd>
            </>
          )}
        </dl>
      </section>
      <section className="card flush">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Item</th>
              <th className="num">Quantity</th>
              <th className="num">Billed</th>
              <th className="num">Unit cost</th>
              <th className="num">Value</th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>
                  {l.itemName}
                  {l.description && l.description !== l.itemName && (
                    <div className="muted small">{l.description}</div>
                  )}
                </td>
                <td className="num">
                  {l.quantity} {l.unit ?? ''}
                </td>
                <td className="num">{l.billedQuantity}</td>
                <td className="num">{formatInr(l.unitCostPaise)}</td>
                <td className="num">{formatInr(l.valuePaise)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={5}>Total</th>
              <th className="num">{formatInr(r.valuePaise)}</th>
            </tr>
          </tfoot>
        </table>
      </section>
      {voiding && (
        <ReasonModal
          title={`Void ${r.receiveNo}`}
          action="Void receipt"
          onClose={() => setVoiding(false)}
          onSubmit={(reason) =>
            voidReceive(r.id, reason).then((v) => {
              setVoiding(false);
              data.setData(v);
            })
          }
        >
          <p>
            The stock and GRNI it posted are reversed. A receipt already billed cannot be voided.
          </p>
        </ReasonModal>
      )}
    </>
  );
}
