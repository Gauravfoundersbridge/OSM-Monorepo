import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { fyOf, fyOptions, QUARTER_LABELS, quarterOf } from '../gstForm';
import { form26q } from '../gstApi';
import { saveFile } from '../useGstinPeriod';

/** Spec 3 §8.2 "Form 26Q data export": the quarter's TDS for the return utility. */
export function Form26qPage(): JSX.Element {
  const { entity } = useEntity();
  const today = todayIso();
  const [fy, setFy] = useState(fyOf(today));
  // The quarter just ended is the one usually being filed.
  const [quarter, setQuarter] = useState(((quarterOf(today) + 2) % 4) + 1);
  const data = useAsync(() => form26q(entity.id, fy, quarter), `${entity.id}|26q|${fy}|${quarter}`);
  const q = data.data;
  const errors = q?.problems.filter((p) => p.level === 'error') ?? [];
  const warnings = q?.problems.filter((p) => p.level === 'warning') ?? [];

  return (
    <>
      <PageHeader
        title="Form 26Q"
        subtitle="The quarterly TDS return on payments other than salary. Books gives the data as two files for the return utility (RPU) or your CA's software."
        actions={
          q &&
          !!q.deductions && (
            <>
              {q.files.map((f) => (
                <button
                  key={f.fileName}
                  type="button"
                  onClick={() => saveFile(f.fileName, f.content, 'text/csv')}
                >
                  Download {f.fileName.includes('challan') ? 'challans' : 'deductees'}
                </button>
              ))}
            </>
          )
        }
      />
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
        <label>
          Quarter
          <select value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {QUARTER_LABELS[n]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !data.data ? (
        <Loading />
      ) : (
        q && (
          <>
            <div className="cards">
              <div className="card stat">
                <span className="muted">Due by</span>
                <strong>{formatDate(q.dueDate)}</strong>
              </div>
              <div className="card stat">
                <span className="muted">TDS deducted</span>
                <strong>{formatInr(q.tdsPaise)}</strong>
                <span className="small muted">{q.deductions} deductions</span>
              </div>
              <div className="card stat">
                <span className="muted">Deposited</span>
                <strong>{formatInr(q.depositedPaise)}</strong>
                <span className="small muted">{q.challans} challans</span>
              </div>
              <div className="card stat">
                <span className="muted">Short</span>
                <strong>{formatInr(Math.max(0, q.tdsPaise - q.depositedPaise))}</strong>
              </div>
            </div>
            {!q.deductions ? (
              <p className="notice">
                No TDS deducted in this quarter: a nil 26Q is not needed if no tax was deducted.
              </p>
            ) : errors.length ? (
              <div className="ui-errors">
                <strong>Fix before preparing the return</strong>
                <ul>
                  {errors.map((p) => (
                    <li key={p.message}>{p.message}</li>
                  ))}
                </ul>
                <Link to="/accounting/tax/tds/challans">Record or allocate challans</Link>
              </div>
            ) : (
              <p className="notice">Ready: every deduction is paid by a challan.</p>
            )}
            {!!warnings.length && (
              <div className="notice warning">
                <ul>
                  {warnings.map((p) => (
                    <li key={p.message}>{p.message}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="card">
              <h3>How to file</h3>
              <ol>
                <li>Download both files.</li>
                <li>
                  In the RPU (or your CA&apos;s software) open Form 26Q for {fy}{' '}
                  {QUARTER_LABELS[quarter]}, fill the deductor details with your TAN, and paste the
                  challan rows, then the deductee rows.
                </li>
                <li>Validate with the FVU, then upload on the TRACES / income-tax portal.</li>
              </ol>
              <p className="small muted">
                Section codes are the RPU&apos;s (94C, 4JB…). Check the columns against your RPU
                version before the first return.
              </p>
            </div>
          </>
        )
      )}
    </>
  );
}
