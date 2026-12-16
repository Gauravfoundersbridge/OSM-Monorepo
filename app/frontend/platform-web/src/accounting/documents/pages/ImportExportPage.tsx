import { ChangeEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { fiscalYearOf, todayIso } from '../../../shared/format';
import { ErrorList, PageHeader } from '../../../shared/ui';
import { useEntity } from '../../entityContext';
import {
  count,
  DATED_EXPORTS,
  EXPORT_LABELS,
  IMPORT_LABELS,
  MAX_IMPORT_BYTES,
} from '../documentLabels';
import { exportFile, importCsv, importTemplate } from '../documentsApi';
import { ExportKind, ImportKind, ImportResult } from '../documentTypes';
import { readText, saveFile } from '../fileActions';

/** CSV export of lists (opens in Excel) and CSV import of customers and items. */
export function ImportExportPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Import and export"
        subtitle="CSV files that open in Excel. Imports are checked row by row before anything is saved."
      />
      <div className="grid two">
        <ExportCard />
        <ImportCard />
      </div>
    </>
  );
}

function ExportCard(): JSX.Element {
  const { entity } = useEntity();
  const year = fiscalYearOf(todayIso());
  const [kind, setKind] = useState<ExportKind>('invoices');
  const [from, setFrom] = useState(year.from);
  const [to, setTo] = useState(todayIso());
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dated = DATED_EXPORTS.includes(kind);

  async function download() {
    setErrors([]);
    setBusy(true);
    try {
      saveFile(await exportFile(entity.id, kind, dated ? from : undefined, dated ? to : undefined));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Export</h2>
      <ErrorList errors={errors} />
      <div className="stack">
        <label>
          What
          <select value={kind} onChange={(e) => setKind(e.target.value as ExportKind)}>
            {(Object.keys(EXPORT_LABELS) as ExportKind[]).map((k) => (
              <option key={k} value={k}>
                {EXPORT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {dated && (
          <>
            <label>
              From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </>
        )}
        <p className="muted small">
          {dated
            ? 'Posted documents dated in this period (drafts are left out). Amounts in rupees.'
            : 'The whole list, with active and inactive records.'}
        </p>
        <div className="ui-actions">
          <button type="button" className="primary" disabled={busy} onClick={download}>
            Download CSV
          </button>
        </div>
      </div>
    </section>
  );
}

function ImportCard(): JSX.Element {
  const { entity } = useEntity();
  const [kind, setKind] = useState<ImportKind>('customers');
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  function reset() {
    setResult(null);
    setErrors([]);
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    reset();
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setErrors(['The file is larger than 1 MB; split it into smaller files']);
      setCsv('');
      setFileName('');
      return;
    }
    setFileName(file.name);
    try {
      setCsv(await readText(file));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function run(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const check = () => run(async () => setResult(await importCsv(entity.id, kind, csv, false)));
  const commit = (skipInvalid: boolean) =>
    run(async () => setResult(await importCsv(entity.id, kind, csv, true, skipInvalid)));

  const imported = result !== null && result.created > 0;
  const canImport = result !== null && !imported && !result.fileProblems.length && result.valid > 0;
  return (
    <section className="card">
      <h2>Import</h2>
      <ErrorList errors={errors} />
      <div className="stack">
        <label>
          What
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ImportKind);
              reset();
            }}
          >
            {(Object.keys(IMPORT_LABELS) as ImportKind[]).map((k) => (
              <option key={k} value={k}>
                {IMPORT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          Start from the template: it has the right columns and one example row. Save it as CSV
          (UTF-8) from Excel. At most 2,000 rows and 1 MB per file.{' '}
          <button
            type="button"
            className="link"
            onClick={() => run(async () => saveFile(await importTemplate(kind)))}
          >
            Download the template
          </button>
        </p>
        <label>
          CSV file
          <input type="file" accept=".csv,text/csv" onChange={pick} />
        </label>
        <div className="ui-actions">
          <button type="button" className="primary" disabled={busy || !csv} onClick={check}>
            Check file
          </button>
        </div>
      </div>
      {result && (
        <div className="import-result" aria-label="Import result">
          {imported ? (
            <p className="notice" role="status">
              Imported {count(result.created, kind === 'customers' ? 'customer' : 'item')} from{' '}
              {fileName}.
              {result.invalid > 0 &&
                ` ${count(result.invalid, 'row')} with problems ${result.invalid === 1 ? 'was' : 'were'} left out.`}
            </p>
          ) : (
            <p className="notice" role="status">
              {fileName}: {count(result.total, 'row')} · {result.valid} ready · {result.invalid}{' '}
              with problems. Nothing is saved yet.
            </p>
          )}
          <ErrorList errors={result.fileProblems} />
          {canImport && (
            <div className="ui-actions">
              {result.invalid === 0 ? (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => commit(false)}
                >
                  Import {count(result.valid, 'row')}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => commit(true)}
                >
                  Import the {count(result.valid, 'good row')}
                </button>
              )}
            </div>
          )}
          {result.rows.some((r) => r.problems.length) && (
            <table>
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Name</th>
                  <th>Problems</th>
                </tr>
              </thead>
              <tbody>
                {result.rows
                  .filter((r) => r.problems.length)
                  .map((r) => (
                    <tr key={r.row}>
                      <td>{r.row}</td>
                      <td>{r.name || '—'}</td>
                      <td>
                        <ul className="plain">
                          {r.problems.map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
