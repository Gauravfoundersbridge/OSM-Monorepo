import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CatalogueEntry, deleteView, listViews, reportCatalogue, SavedView } from '../reportsApi';
import { paramsSummary, reportPath } from '../reportsForm';

/** Reports home (Spec 3 §16): every report by group, search, and the saved views. */
export function ReportsHomePage(): JSX.Element {
  const { entity } = useEntity();
  const catalogue = useAsync(reportCatalogue, 'reports-catalogue');
  const views = useAsync(() => listViews(entity.id), `${entity.id}|report-views`);
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const term = search.trim().toLowerCase();
  const matches = (r: CatalogueEntry) =>
    !term || r.name.toLowerCase().includes(term) || r.description.toLowerCase().includes(term);
  const nameOf = (code: string) =>
    catalogue.data?.reports.find((r) => r.code === code)?.name ?? code;

  const remove = async (view: SavedView) => {
    setErrors([]);
    try {
      await deleteView(view.id);
      views.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Every report in one place. Open one, choose the dates, compare periods, click a number to see the entries behind it, and download it as Excel, PDF or CSV."
        actions={
          <Link className="button" to="/accounting/reports/schedules">
            Scheduled reports
          </Link>
        }
      />
      <div className="filters">
        <label>
          Find a report
          <input
            type="search"
            value={search}
            placeholder="ageing, balance sheet, GST…"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      <ErrorList errors={[...catalogue.errors, ...views.errors, ...errors]} />
      {!!views.data?.length && !term && (
        <section className="card flush">
          <h3 className="pad">Saved views</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>View</th>
                  <th>Report</th>
                  <th>Choices</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {views.data.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <Link
                        to={`/accounting/reports/view/${v.reportCode}?${new URLSearchParams(v.params)}`}
                      >
                        {v.name}
                      </Link>
                    </td>
                    <td>{nameOf(v.reportCode)}</td>
                    <td className="small muted">{paramsSummary(v.params)}</td>
                    <td className="row-actions">
                      <button type="button" className="link danger" onClick={() => remove(v)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {catalogue.loading && !catalogue.data ? (
        <Loading />
      ) : catalogue.data ? (
        <div className="report-groups">
          {Object.entries(catalogue.data.groups).map(([group, heading]) => {
            const list = catalogue.data!.reports.filter((r) => r.group === group && matches(r));
            if (!list.length) return null;
            return (
              <section key={group} className="card">
                <h3>{heading}</h3>
                <ul className="report-list">
                  {list.map((r) => (
                    <li key={r.code}>
                      <Link to={reportPath(r)}>{r.name}</Link>
                      <span className="small muted">{r.description}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : null}
      {catalogue.data && !catalogue.data.reports.some(matches) && (
        <EmptyState title={`No report matches "${search}"`} />
      )}
    </>
  );
}
