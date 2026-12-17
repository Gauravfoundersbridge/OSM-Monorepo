import { Link } from 'react-router-dom';
import { formatDate } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { listCloseMonths } from '../closeApi';
import { PERIOD_STATUS } from '../closeForm';

/** Spec 3 §8.3 "Period close": every month with its status and how far its checklist got. */
export function CloseMonthsPage(): JSX.Element {
  const { entity } = useEntity();
  const months = useAsync(() => listCloseMonths(entity.id), `${entity.id}|close-months`);
  return (
    <>
      <PageHeader
        title="Close Checklist"
        subtitle="Closing a month means checking the books are complete and right, then stopping changes to it. Open a month to see what Books checked and what is left to do."
      />
      <ErrorList errors={months.errors} />
      {months.loading && !months.data ? (
        <Loading />
      ) : !months.data?.length ? (
        <EmptyState title="No months yet" />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Status</th>
                  <th className="num">Ticked by hand</th>
                </tr>
              </thead>
              <tbody>
                {months.data.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <Link to={`/accounting/close/${m.id}`}>{m.name}</Link>
                    </td>
                    <td className="nowrap">{formatDate(m.periodStart)}</td>
                    <td className="nowrap">{formatDate(m.periodEnd)}</td>
                    <td>
                      <Badge tone={PERIOD_STATUS[m.status].tone}>
                        {PERIOD_STATUS[m.status].label}
                      </Badge>
                    </td>
                    <td className="num">{m.ticked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
