import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { saveFile } from '../../gst/useGstinPeriod';
import { listGstRegistrations } from '../../tax/taxApi';
import { useChart } from '../../useChart';
import { myAudit } from '../../audit/auditApi';
import { viewAsAuditor } from '../../audit/viewAs';
import { ScheduleModal } from '../components/ScheduleModal';
import {
  CatalogueEntry,
  createView,
  exportReport,
  FileFormat,
  listViews,
  reportCatalogue,
  ReportColumn,
  ReportResult,
  ReportRow,
  runReport,
} from '../reportsApi';
import {
  ACCOUNTING_BASES,
  AS_OF_PRESETS,
  BASES,
  cellText,
  changeParams,
  COMPARISONS,
  drillPath,
  FILE_FORMATS,
  FORMATS,
  paramsFrom,
  PRESETS,
  SHOWS_ZERO,
  SPLITS,
} from '../reportsForm';

/** The report viewer (Spec 3 §16): one screen for every report; choices live in the URL. */
export function ReportViewerPage(): JSX.Element {
  const { code = '' } = useParams();
  const catalogue = useAsync(reportCatalogue, 'reports-catalogue');
  const entry = catalogue.data?.reports.find((r) => r.code === code && r.runnable);
  if (catalogue.loading && !catalogue.data) return <Loading />;
  if (!entry)
    return (
      <>
        <ErrorList errors={catalogue.errors} />
        <EmptyState title="This report does not exist">
          <Link to="/accounting/reports">All reports</Link>
        </EmptyState>
      </>
    );
  return <Viewer entry={entry} />;
}

function Viewer({ entry }: { entry: CatalogueEntry }): JSX.Element {
  const { entity } = useEntity();
  const [search, setSearch] = useSearchParams();
  // An auditor starts on the year under audit (local development "view as auditor").
  const auditor = viewAsAuditor();
  const audit = useAsync(
    () => (auditor ? myAudit() : Promise.resolve(null)),
    `audit-me|${auditor ?? ''}`,
  );
  const window_ = audit.data?.engagements.find(
    (e) => e.entityId === entity.id && e.status === 'active',
  );
  useEffect(() => {
    if (!window_ || search.get('from') || entry.options?.dates === 'today') return;
    const asOfReport = entry.options?.dates === 'as_of';
    setSearch(
      {
        preset: 'custom',
        from: asOfReport ? window_.yearTo : window_.yearFrom,
        to: window_.yearTo,
      },
      { replace: true },
    );
  }, [window_, search, entry.options?.dates, setSearch]);
  const params = paramsFrom(search, entry);
  const query = { entityId: entity.id, ...params };
  const key = `${entity.id}|${entry.code}|${new URLSearchParams(params)}`;
  const report = useAsync(() => runReport(entry.code, query), key);
  const views = useAsync(
    () => listViews(entity.id, entry.code),
    `${entity.id}|views|${entry.code}`,
  );
  const registrations = useAsync(
    () => (entry.options?.gstin ? listGstRegistrations(entity.id) : Promise.resolve([])),
    `${entity.id}|gstins|${entry.code}`,
  );
  const [explain, setExplain] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<FileFormat | null>(null);
  const options = entry.options ?? { dates: 'period' as const };
  const asOf = options.dates === 'as_of';
  const today = options.dates === 'today';
  const chart = useChart(entity.id);
  const accountChoices = (chart.data?.accounts ?? []).filter((a) =>
    options.account === 'bank'
      ? a.accountType === 'bank'
      : options.account === 'cash'
        ? a.accountType === 'cash'
        : !!options.account,
  );
  const set = (patch: Record<string, string>) =>
    setSearch(changeParams(params, patch), { replace: false });

  async function download(format: FileFormat) {
    setErrors([]);
    setBusy(format);
    try {
      const file = await exportReport(entry.code, query, format);
      saveFile(file.fileName, file.blob);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  const r = report.data;
  return (
    <>
      <PageHeader
        title={entry.name}
        subtitle={
          r
            ? `${r.entityName} · ${r.subtitle} · ${r.basis === 'cash' ? 'Cash' : 'Accrual'} basis`
            : entry.description
        }
        actions={
          <>
            <button type="button" onClick={() => setSaving(true)}>
              Save view
            </button>
            <button type="button" onClick={() => setScheduling(true)}>
              Schedule
            </button>
            {FILE_FORMATS.map(([format, label]) => (
              <button
                key={format}
                type="button"
                disabled={!!busy || !r}
                onClick={() => download(format)}
              >
                {busy === format ? 'Preparing…' : label}
              </button>
            ))}
          </>
        }
      />
      <div className="filters report-filters">
        {!today && (
          <label>
            {asOf ? 'As of' : 'Period'}
            <select
              value={params.preset ?? 'custom'}
              onChange={(e) =>
                set(
                  e.target.value === 'custom'
                    ? {
                        preset: 'custom',
                        from: r?.params.from ?? todayIso(),
                        to: r?.params.to ?? todayIso(),
                      }
                    : { preset: e.target.value },
                )
              }
            >
              {(asOf ? AS_OF_PRESETS : PRESETS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {!today &&
          params.preset === 'custom' &&
          (asOf ? (
            <label>
              Date
              <input
                type="date"
                value={params.to ?? ''}
                onChange={(e) =>
                  e.target.value &&
                  set({ preset: 'custom', from: e.target.value, to: e.target.value })
                }
              />
            </label>
          ) : (
            <>
              <label>
                From
                <input
                  type="date"
                  value={params.from ?? ''}
                  onChange={(e) => e.target.value && set({ from: e.target.value })}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={params.to ?? ''}
                  onChange={(e) => e.target.value && set({ to: e.target.value })}
                />
              </label>
            </>
          ))}
        {options.compare && (
          <label>
            Compare with
            <select
              value={params.compare ?? 'none'}
              onChange={(e) => set({ compare: e.target.value })}
            >
              {COMPARISONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {asOf && value === 'previous_period'
                    ? 'End of the month before'
                    : asOf && value === 'previous_year'
                      ? 'Same date last year'
                      : label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.columns && (
          <label>
            Columns
            <select
              value={params.columns ?? 'total'}
              onChange={(e) => set({ columns: e.target.value })}
            >
              {SPLITS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.format && (
          <label>
            Format
            <select
              value={params.format ?? 'standard'}
              onChange={(e) => set({ format: e.target.value })}
            >
              {FORMATS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.cashBasis && (
          <label>
            Basis
            <select
              value={params.accounting ?? 'accrual'}
              onChange={(e) => set({ accounting: e.target.value })}
            >
              {ACCOUNTING_BASES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.account && (
          <label>
            Account
            <select
              value={params.accountId ?? ''}
              onChange={(e) => set({ accountId: e.target.value })}
            >
              <option value="">{options.account === 'any' ? 'All accounts' : 'All of them'}</option>
              {accountChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.basis && (
          <label>
            Age
            <select
              value={params.basis ?? 'due_date'}
              onChange={(e) => set({ basis: e.target.value })}
            >
              {BASES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.gstin && !!registrations.data?.length && (
          <label>
            GSTIN
            <select
              value={params.gstRegistrationId ?? ''}
              onChange={(e) => set({ gstRegistrationId: e.target.value })}
            >
              <option value="">All</option>
              {registrations.data.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.gstin}
                </option>
              ))}
            </select>
          </label>
        )}
        {!!views.data?.length && (
          <label>
            Saved view
            <select
              value=""
              onChange={(e) => {
                const view = views.data?.find((v) => v.id === e.target.value);
                if (view) setSearch(view.params);
              }}
            >
              <option value="">Choose…</option>
              {views.data.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {SHOWS_ZERO.has(entry.code) && (
          <label className="check">
            <input
              type="checkbox"
              checked={params.showZero === 'true'}
              onChange={(e) => set({ showZero: e.target.checked ? 'true' : 'false' })}
            />
            Show accounts with no amount
          </label>
        )}
        {params.partyId && (
          <button type="button" className="link" onClick={() => set({ partyId: '' })}>
            Show everyone
          </button>
        )}
        <button type="button" className="link" onClick={() => setExplain(!explain)}>
          {explain ? 'Hide explanation' : 'Explain these numbers'}
        </button>
      </div>
      <ErrorList errors={[...report.errors, ...errors]} />
      {explain && r && <Explain report={r} />}
      {report.loading && !r ? (
        <Loading />
      ) : r ? (
        <>
          <ReportTable report={r} params={params} />
          {!!r.notes?.length && (
            <ul className="report-notes small muted">
              {r.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <ul className="report-checks">
            {r.checks.map((c) => (
              <li key={c.label}>
                <Badge tone={c.ok ? 'success' : 'danger'}>{c.ok ? 'Tied' : 'Not tied'}</Badge>{' '}
                {c.label}
                <span className="small muted"> · {c.detail}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {saving && (
        <SaveViewModal
          onClose={() => setSaving(false)}
          onSave={async (name) => {
            await createView({ entityId: entity.id, reportCode: entry.code, name, params });
            setSaving(false);
            views.reload();
          }}
        />
      )}
      {scheduling && (
        <ScheduleModal
          reportCode={entry.code}
          reportName={entry.name}
          params={params}
          onClose={() => setScheduling(false)}
          onSaved={() => setScheduling(false)}
        />
      )}
    </>
  );
}

function Explain({ report }: { report: ReportResult }): JSX.Element {
  const formulas = report.rows.filter((r) => r.formula);
  return (
    <div className="notice">
      <strong>How these numbers are made</strong>
      <ul>
        {report.explain.map((line) => (
          <li key={line}>{line}</li>
        ))}
        {formulas.map((r) => (
          <li key={r.key}>
            <strong>{r.label}</strong>: {r.formula}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReportTable({
  report,
  params,
}: {
  report: ReportResult;
  params: Record<string, string>;
}): JSX.Element {
  if (!report.rows.length) return <EmptyState title="Nothing to show for these choices" />;
  const [first, ...rest] = report.columns;
  return (
    <div className="card flush">
      <div className="table-wrap">
        <table className={report.columns.length > 7 ? 'report-table dense' : 'report-table'}>
          <thead>
            <tr>
              <th>{first.label}</th>
              {rest.map((c) => (
                <th
                  key={c.key}
                  className={c.kind === 'text' || c.kind === 'date' ? undefined : 'num'}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <Row key={row.key} row={row} columns={report.columns} params={params} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Row({
  row,
  columns,
  params,
}: {
  row: ReportRow;
  columns: ReportColumn[];
  params: Record<string, string>;
}): JSX.Element {
  const [first, ...rest] = columns;
  const firstMoney = rest.find((c) => c.kind === 'money');
  // The name links where the first amount column leads (a ledger needs a column's dates).
  const nameLink = drillPath(row.drill, firstMoney ?? first, params);
  return (
    <tr className={`report-row ${row.style}`}>
      <td style={{ paddingLeft: `${0.75 + row.level * 1.1}rem` }} title={row.formula}>
        {nameLink ? <Link to={nameLink}>{row.label}</Link> : row.label}
        {row.accountCode && <span className="small muted"> {row.accountCode}</span>}
      </td>
      {rest.map((c) => {
        const value = row.cells[c.key];
        const text = row.style === 'section' ? '' : cellText(c, value, formatInr, formatDate);
        const link = c.kind === 'money' && text ? drillPath(row.drill, c, params) : null;
        const negative = typeof value === 'number' && value < 0 && c.kind !== 'number';
        return (
          <td
            key={c.key}
            className={`${c.kind === 'text' || c.kind === 'date' ? '' : 'num'}${negative ? ' loss' : ''}${c.kind === 'text' ? '' : ' nowrap'}`}
          >
            {link ? <Link to={link}>{text}</Link> : text}
          </td>
        );
      })}
    </tr>
  );
}

function SaveViewModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}): JSX.Element {
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const save = async () => {
    if (!name.trim()) return setErrors(['Give the view a name']);
    setErrors([]);
    try {
      await onSave(name.trim());
    } catch (error) {
      setErrors(errorMessages(error));
    }
  };
  return (
    <Modal
      title="Save these choices as a view"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            Save view
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <label>
        Name
        <input
          value={name}
          maxLength={80}
          placeholder="Monthly P&L, Schedule III"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <p className="small muted">
        The view keeps the period choice (for example "Last month"), so it shows the right month
        whenever you open it.
      </p>
    </Modal>
  );
}
