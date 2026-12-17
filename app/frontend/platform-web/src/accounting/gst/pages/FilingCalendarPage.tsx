import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { calendarTone, fyOf, fyOptions, periodLabel } from '../gstForm';
import { filingCalendar } from '../gstApi';
import { CalendarRow } from '../gstTypes';

type Show = 'open' | 'all';

const LINK: Record<CalendarRow['kind'], (r: CalendarRow) => string> = {
  gstr1: () => '/accounting/gst/gstr1',
  gstr3b: () => '/accounting/gst/gstr3b',
  tds_payment: () => '/accounting/tax/tds/challans',
  form26q: () => '/accounting/tax/tds/26q',
};

/** Spec 3 §8.1 "Filing status": every return and TDS payment of the year, with due dates. */
export function FilingCalendarPage(): JSX.Element {
  const { entity } = useEntity();
  const today = todayIso();
  const [fy, setFy] = useState(fyOf(today));
  const [show, setShow] = useState<Show>('open');
  // The year's last day, or today for the current year.
  const asOf = fy === fyOf(today) ? today : `${Number(fy.slice(0, 4)) + 1}-03-31`;
  const data = useAsync(() => filingCalendar(entity.id, asOf), `${entity.id}|calendar|${asOf}`);
  const rows = data.data ?? [];
  const open = rows.filter((r) => !['filed', 'paid', 'nothing_due'].includes(r.status));
  const late = open.filter((r) => r.daysLate > 0);
  const nextDue = open
    .filter((r) => r.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const shown = (show === 'open' ? open : rows)
    .slice()
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));

  return (
    <>
      <PageHeader
        title="Filing Calendar"
        subtitle="GST returns and TDS payments of the year: what is due, what was filed, and what is late."
        actions={
          <>
            <Link className="button" to="/accounting/gst/gstr1">
              GSTR-1
            </Link>
            <Link className="button primary" to="/accounting/gst/gstr3b">
              GSTR-3B
            </Link>
          </>
        }
      />
      <div className="cards">
        <div className="card stat">
          <span className="muted">Next due</span>
          <strong>{nextDue ? formatDate(nextDue.dueDate) : '—'}</strong>
          <span className="small muted">
            {nextDue
              ? `${nextDue.label} · ${periodLabel(nextDue.period)}${nextDue.gstin ? ` · ${nextDue.gstin}` : ''}`
              : 'Nothing open'}
          </span>
        </div>
        <div className="card stat">
          <span className="muted">Open</span>
          <strong>{open.length}</strong>
          <span className="small muted">returns and payments not done</span>
        </div>
        <div className="card stat">
          <span className="muted">Late</span>
          <strong>{late.length}</strong>
          <span className="small muted">past their due date</span>
        </div>
        <div className="card stat">
          <span className="muted">Filed this year</span>
          <strong>{rows.filter((r) => r.status === 'filed').length}</strong>
          <span className="small muted">GSTR-1 and GSTR-3B</span>
        </div>
      </div>
      <div className="filters">
        <label>
          Financial year
          <select value={fy} onChange={(e) => setFy(e.target.value)}>
            {fyOptions(today).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Tabs<Show>
        items={[
          { value: 'open', label: 'Open', count: open.length },
          { value: 'all', label: 'All', count: rows.length },
        ]}
        value={show}
        onChange={setShow}
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data ? (
        <Loading />
      ) : !shown.length ? (
        <EmptyState title={show === 'open' ? 'Nothing open' : 'No returns yet'}>
          <p className="muted">Returns appear from the month your GSTIN was registered in Books.</p>
        </EmptyState>
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Return</th>
                  <th>Period</th>
                  <th>GSTIN</th>
                  <th>Due date</th>
                  <th>Status</th>
                  <th>ARN / paid on</th>
                  <th className="num">Late fee (estimate)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const tone = calendarTone(r);
                  return (
                    <tr key={`${r.kind}|${r.gstRegistrationId}|${r.period}`}>
                      <td>{r.label}</td>
                      <td>
                        {r.kind === 'form26q'
                          ? `Quarter to ${periodLabel(r.period)}`
                          : periodLabel(r.period)}
                      </td>
                      <td className="small">{r.gstin ?? '—'}</td>
                      <td className="nowrap">{formatDate(r.dueDate)}</td>
                      <td>
                        <Badge tone={tone.tone}>{tone.label}</Badge>
                      </td>
                      <td className="small">
                        {r.arn ?? ''}
                        {r.filedOn ? `${r.arn ? ' · ' : ''}${formatDate(r.filedOn)}` : ''}
                      </td>
                      <td className="num">
                        {r.lateFeeEstimatePaise ? formatInr(r.lateFeeEstimatePaise) : ''}
                      </td>
                      <td className="row-actions">
                        <Link to={LINK[r.kind](r)}>Open</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="small muted">
        Due dates are the law&apos;s defaults (GSTR-1 by the 11th, GSTR-3B by the 20th; quarterly
        filers the 13th and 22nd or 24th; TDS by the 7th, March by 30 April). The government often
        extends them: file by the date the portal shows. The late fee is an estimate at ₹50 a day
        before its cap.
      </p>
    </>
  );
}
