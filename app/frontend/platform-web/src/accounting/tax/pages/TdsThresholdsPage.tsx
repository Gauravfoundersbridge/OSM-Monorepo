import { useState } from 'react';
import { formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { tdsThresholds } from '../taxApi';
import { financialYearOf, financialYears, THRESHOLD_MODE_LABELS } from '../taxLabels';
import { ThresholdRow } from '../taxTypes';

/** How much was paid to each deductee under each section this year, against the limit. */
export function TdsThresholdsPage(): JSX.Element {
  const { entity } = useEntity();
  const [fy, setFy] = useState(financialYearOf(todayIso()));
  const data = useAsync(() => tdsThresholds(entity.id, fy), `${entity.id}|${fy}`);
  const rows = data.data ?? [];

  return (
    <>
      <PageHeader
        title="TDS Limits by Vendor"
        subtitle="TDS starts once a vendor's payments under a section cross the limit; then the earlier untaxed bills are taxed too."
        actions={
          <label>
            Financial year{' '}
            <select value={fy} onChange={(e) => setFy(e.target.value)}>
              {financialYears(entity.booksBeginDate, todayIso()).map((y) => (
                <option key={y} value={y}>
                  FY {y}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {data.data && rows.length === 0 && <EmptyState title={`No TDS entries in FY ${fy}`} />}
      {rows.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Deductee</th>
                <th>Section</th>
                <th className="num">Entries</th>
                <th className="num">Paid this year</th>
                <th>Against the limit</th>
                <th className="num">TDS</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.section}|${r.deducteeKey}`}>
                  <td>
                    {r.deducteeName}
                    <div className="muted small">{r.pan ?? 'No PAN'}</div>
                  </td>
                  <td>
                    {r.section}
                    {r.mode && <div className="muted small">{THRESHOLD_MODE_LABELS[r.mode]}</div>}
                  </td>
                  <td className="num">{r.deductions}</td>
                  <td className="num">{formatInr(r.basePaise)}</td>
                  <td>
                    <LimitBar row={r} />
                  </td>
                  <td className="num">{formatInr(r.tdsPaise)}</td>
                  <td>
                    {r.status === 'crossed' ? (
                      <Badge tone="warning">TDS applies</Badge>
                    ) : r.status === 'below' ? (
                      <Badge tone="success">Below limit</Badge>
                    ) : (
                      <Badge>No limit</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

/** Paid so far as a share of the limit (monthly limits are shown as a yearly total only). */
function LimitBar({ row }: { row: ThresholdRow }): JSX.Element {
  if (row.limitPaise === null || row.mode === 'monthly')
    return (
      <span className="muted small">
        {row.mode === 'monthly' ? `${formatInr(row.limitPaise ?? 0)} a month` : '—'}
      </span>
    );
  const share = Math.min(100, Math.round((row.basePaise / row.limitPaise) * 100));
  return (
    <div className="limit">
      <div className="limit-track" aria-hidden="true">
        <div
          className={share >= 100 ? 'limit-fill over' : 'limit-fill'}
          style={{ width: `${share}%` }}
        />
      </div>
      <span className="small muted">
        {share}% of {formatInr(row.limitPaise)}
      </span>
    </div>
  );
}
