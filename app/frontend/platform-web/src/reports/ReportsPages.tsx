import '../ndr/ndr.css';
import '../returns/returns.css';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { isNotFound } from '../channels/helpers';
import { errorMessages } from '../orders/api';
import { exportReportCsv, listReports, runReport } from './api';
import {
  changePercent,
  formatCell,
  humanise,
  isNumeric,
  PRESET_LABELS,
  presetRange,
} from './helpers';
import { Preset, ReportDefinition, ReportQuery, ReportResult } from './types';

const PRESETS = Object.keys(PRESET_LABELS) as Preset[];

/** Reports index (Build Spec 1 §15): every OMS report, opened in the generic viewer. */
export function ReportsIndexPage(): JSX.Element {
  const [reports, setReports] = useState<ReportDefinition[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    listReports()
      .then(setReports)
      .catch((error: unknown) => {
        setReports([]);
        if (isNotFound(error)) setMissing(true);
        else setErrors(errorMessages(error));
      });
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p>
            Order, shipping, NDR, RTO, returns, refunds, channel and margin reports. Pick a period,
            group the rows, compare with the previous period and export to CSV.
          </p>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {missing && (
        <div className="sample-banner" role="note">
          <strong>Not available yet.</strong> Reports are not running on this server.
        </div>
      )}
      {!reports && <p className="muted">Loading…</p>}
      {reports && reports.length > 0 && (
        <div className="account-grid">
          {reports.map((r) => (
            <Link
              key={r.code}
              to={`/orders/reports/${encodeURIComponent(r.code)}`}
              className="card provider-card"
            >
              <strong>{r.title}</strong>
              {r.description && <small>{r.description}</small>}
              {r.groupBys.length > 0 && (
                <small className="muted">Group by {r.groupBys.map(humanise).join(', ')}</small>
              )}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/** Generic report viewer: period presets, group-by, comparison, filters, totals, CSV export. */
export function ReportViewerPage(): JSX.Element {
  const { code = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [definition, setDefinition] = useState<ReportDefinition | null>(null);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);

  const presetParam = params.get('preset') as Preset | null;
  const preset: Preset = presetParam && PRESETS.includes(presetParam) ? presetParam : 'last30';
  const query: ReportQuery = useMemo(() => {
    const filters: Record<string, string> = {};
    for (const f of definition?.filters ?? []) {
      const v = params.get(f.key);
      if (v) filters[f.key] = v;
    }
    return {
      preset,
      from: params.get('from') ?? undefined,
      to: params.get('to') ?? undefined,
      groupBy: params.get('groupBy') ?? definition?.groupBys[0] ?? undefined,
      compare: params.get('compare') === '1',
      filters,
    };
  }, [params, preset, definition]);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  useEffect(() => {
    listReports()
      .then((all) => setDefinition(all.find((r) => r.code === code) ?? null))
      .catch(() => setDefinition(null));
  }, [code]);

  useEffect(() => {
    let active = true;
    setResult(null);
    setErrors([]);
    runReport(code, query)
      .then((r) => active && setResult(r))
      .catch((error: unknown) => {
        if (!active) return;
        setResult({ columns: [], rows: [] });
        setErrors(
          isNotFound(error)
            ? ['This report is not available on this server yet.']
            : errorMessages(error),
        );
      });
    return () => {
      active = false;
    };
  }, [code, query]);

  async function exportCsv() {
    setExporting(true);
    try {
      await exportReportCsv(code, query);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setExporting(false);
    }
  }

  const range = preset === 'custom' ? { from: query.from, to: query.to } : presetRange(preset);
  const firstKey = result?.columns[0]?.key;
  const previousByKey = useMemo(() => {
    const map = new Map<string, Record<string, string | number | null>>();
    if (firstKey)
      for (const row of result?.comparison?.rows ?? []) map.set(String(row[firstKey]), row);
    return map;
  }, [result, firstKey]);

  return (
    <>
      <div className="page-head">
        <div>
          <p className="muted">
            <Link to="/orders/reports">Reports</Link>
          </p>
          <h1>{definition?.title ?? humanise(code)}</h1>
          {definition?.description && <p>{definition.description}</p>}
        </div>
        <div className="actions">
          <button type="button" disabled={exporting} onClick={() => void exportCsv()}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="card">
        <div className="filters">
          <select
            aria-label="Period"
            value={preset}
            onChange={(e) => update({ preset: e.target.value === 'last30' ? '' : e.target.value })}
          >
            {PRESETS.map((p) => (
              <option key={p} value={p}>
                {PRESET_LABELS[p]}
              </option>
            ))}
          </select>
          {preset === 'custom' && (
            <>
              <input
                type="date"
                aria-label="From"
                value={params.get('from') ?? ''}
                onChange={(e) => update({ from: e.target.value })}
              />
              <input
                type="date"
                aria-label="To"
                value={params.get('to') ?? ''}
                onChange={(e) => update({ to: e.target.value })}
              />
            </>
          )}
          {definition && definition.groupBys.length > 0 && (
            <label className="inline">
              Group by{' '}
              <select
                aria-label="Group by"
                value={query.groupBy ?? ''}
                onChange={(e) => update({ groupBy: e.target.value })}
              >
                {definition.groupBys.map((g) => (
                  <option key={g} value={g}>
                    {humanise(g)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {definition?.filters.map((f) => (
            <input
              key={f.key}
              type={f.type === 'date' ? 'date' : 'text'}
              aria-label={f.label}
              placeholder={f.label}
              defaultValue={params.get(f.key) ?? ''}
              onBlur={(e) => update({ [f.key]: e.target.value.trim() })}
            />
          ))}
          <label className="check">
            <input
              type="checkbox"
              checked={!!query.compare}
              onChange={(e) => update({ compare: e.target.checked ? '1' : '' })}
            />{' '}
            Compare with previous period
          </label>
          <span className="muted">
            {range.from} – {range.to}
          </span>
        </div>

        {!result && <p className="muted">Running…</p>}
        {result && result.rows.length === 0 && errors.length === 0 && (
          <div className="empty">
            <strong>No rows for this period</strong>
            Try a longer period or another grouping.
          </div>
        )}
        {result && result.rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label={definition?.title ?? code}>
              <thead>
                <tr>
                  {result.columns.map((c) => (
                    <th key={c.key} className={isNumeric(c.type) ? 'num' : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, i) => {
                  const previous = firstKey ? previousByKey.get(String(row[firstKey])) : undefined;
                  return (
                    <tr key={i}>
                      {result.columns.map((c) => {
                        const change =
                          query.compare && previous && isNumeric(c.type)
                            ? changePercent(row[c.key], previous[c.key])
                            : null;
                        return (
                          <td key={c.key} className={isNumeric(c.type) ? 'num' : undefined}>
                            {formatCell(row[c.key], c.type)}
                            {change !== null && (
                              <div className={`cell-sub ${change >= 0 ? 'up' : 'down'}`}>
                                {change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(1)}%
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              {result.totals && (
                <tfoot>
                  <tr>
                    {result.columns.map((c, i) => (
                      <th key={c.key} className={isNumeric(c.type) ? 'num' : undefined}>
                        {i === 0 && !isNumeric(c.type)
                          ? 'Total'
                          : formatCell(result.totals?.[c.key] ?? null, c.type)}
                      </th>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>
    </>
  );
}
