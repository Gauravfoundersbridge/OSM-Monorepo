import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { RUN_STATUS_LABELS, RUN_STATUS_TONES } from '../purchaseForm';
import { listPaymentRuns } from '../purchasesApi';

/** Payment runs: a batch of bills to pay together, approved by a second person, then paid. */
export function PaymentRunsPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => listPaymentRuns(entity.id, { page: 1 }), `${entity.id}|runs`);
  const page = data.data;
  return (
    <>
      <PageHeader
        title="Payment Runs"
        subtitle="Pick the bills to pay, get them approved, download the bank file, then mark paid."
        actions={
          <Link className="button primary" to="/accounting/payment-runs/new">
            + New payment run
          </Link>
        }
      />
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && <EmptyState title="No payment runs yet" />}
      {page && page.total > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Run#</th>
                <th>Payment date</th>
                <th>Status</th>
                <th>Made by</th>
                <th>Approved by</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((r) => (
                <tr key={r.id} className={r.status === 'cancelled' ? 'inactive' : ''}>
                  <td>
                    <Link to={`/accounting/payment-runs/${r.id}`}>{r.runNo}</Link>
                  </td>
                  <td>{formatDate(r.paymentDate)}</td>
                  <td>
                    <Badge tone={RUN_STATUS_TONES[r.status]}>{RUN_STATUS_LABELS[r.status]}</Badge>
                  </td>
                  <td className="small">{r.createdBy}</td>
                  <td className="small">{r.approvedBy ?? ''}</td>
                  <td className="num">{formatInr(r.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
