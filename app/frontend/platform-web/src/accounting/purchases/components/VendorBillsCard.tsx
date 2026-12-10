import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { BILL_STATUS_LABELS, BILL_STATUS_TONES } from '../purchaseForm';
import { listBills, vendorCreditsAvailable } from '../purchasesApi';

/** On a vendor's page: recent bills, what we owe, and unused advances or vendor credits. */
export function VendorBillsCard({ vendorId }: { vendorId: string }): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(async () => {
    const [bills, credits] = await Promise.all([
      listBills(entity.id, { vendorId, pageSize: 20 }),
      vendorCreditsAvailable(entity.id, vendorId),
    ]);
    return { bills, credits };
  }, `${entity.id}|${vendorId}|vendor-bills`);
  const bills = data.data?.bills;
  const credits = data.data?.credits;

  return (
    <section className="card flush">
      <div className="group-head">
        <h2>Bills</h2>
        <span className="actions">
          {bills && (
            <span className="muted small">Outstanding {formatInr(bills.outstandingPaise)}</span>
          )}
          <Link className="button" to={`/accounting/payments-made/new?vendorId=${vendorId}`}>
            Record payment
          </Link>
          <Link className="button" to="/accounting/bills/new">
            + New bill
          </Link>
        </span>
      </div>
      <ErrorList errors={data.errors} />
      {credits && credits.totalPaise > 0 && (
        <p className="notice pad">
          Unused credit {formatInr(credits.totalPaise)}:{' '}
          {credits.payments.map((p) => (
            <span key={p.id}>
              <Link to={`/accounting/payments-made/${p.id}`}>{p.paymentNo}</Link> (
              {formatInr(p.unappliedPaise)}){' '}
            </span>
          ))}
          {credits.vendorCredits.map((c) => (
            <span key={c.id}>
              <Link to={`/accounting/vendor-credits/${c.id}`}>{c.creditNo}</Link> (
              {formatInr(c.balancePaise)}){' '}
            </span>
          ))}
        </p>
      )}
      {bills && bills.items.length === 0 && <p className="muted pad">No bills yet.</p>}
      {bills && bills.items.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Bill#</th>
              <th>Status</th>
              <th>Due</th>
              <th className="num">Amount</th>
              <th className="num">Balance</th>
            </tr>
          </thead>
          <tbody>
            {bills.items.map((b) => (
              <tr key={b.id} className={b.status === 'void' ? 'inactive' : ''}>
                <td>{formatDate(b.billDate)}</td>
                <td>
                  <Link to={`/accounting/bills/${b.id}`}>{b.billNo}</Link>
                </td>
                <td>
                  <Badge tone={BILL_STATUS_TONES[b.displayStatus]}>
                    {BILL_STATUS_LABELS[b.displayStatus]}
                  </Badge>
                </td>
                <td>{formatDate(b.dueDate)}</td>
                <td className="num">{formatInr(b.totalPaise)}</td>
                <td className="num">{b.status === 'posted' ? formatInr(b.balancePaise) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
