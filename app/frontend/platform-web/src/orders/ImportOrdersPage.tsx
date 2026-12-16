import { DragEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import {
  downloadImportErrors,
  downloadImportTemplate,
  errorMessages,
  getImportJob,
  listImportMappings,
  previewImport,
  saveImportMapping,
  startImportJob,
} from './api';
import { IMPORT_TARGETS, sampleDataEnabled, sampleImportPreview } from './sampleOrders';
import { SampleBanner } from './shared';
import { ImportJob, ImportMapping, ImportPreview } from './types';

const STEPS = ['Upload', 'Map columns', 'Preview', 'Import', 'Result'] as const;
type Step = 0 | 1 | 2 | 3 | 4;
const POLL_MS = 1000;

const cell = (row: Record<string, string> | string[], columns: string[], column: string) =>
  Array.isArray(row) ? (row[columns.indexOf(column)] ?? '') : (row[column] ?? '');

function saveText(text: string, name: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  } catch {
    // Old browsers without Blob URLs: nothing to download.
  }
}

/** Bulk import v2 (§5.4): upload → mapping → preview → job with progress → result and errors file. */
export function ImportOrdersPage(): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>(0);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [savedMappings, setSavedMappings] = useState<ImportMapping[]>([]);
  const [mappingName, setMappingName] = useState('');
  const [mappingSaved, setMappingSaved] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [sample, setSample] = useState(false);

  useEffect(() => {
    let active = true;
    listImportMappings()
      .then((items) => active && setSavedMappings(items))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  function choose(next: File | undefined) {
    setErrors([]);
    if (!next) return;
    if (/\.xls$/i.test(next.name)) {
      setErrors([
        'Old Excel format (.xls) is not supported. Save the file as .xlsx and upload again.',
      ]);
      return;
    }
    if (!/\.(csv|xlsx)$/i.test(next.name)) {
      setErrors(['Choose a CSV or Excel file (.csv, .xlsx).']);
      return;
    }
    setFile(next);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  }

  async function loadPreview(withMapping?: Record<string, string>): Promise<ImportPreview | null> {
    if (!file) return null;
    setBusy(true);
    setErrors([]);
    try {
      const result = await previewImport(file, withMapping);
      setSample(false);
      setPreview(result);
      return result;
    } catch (error) {
      if (sampleDataEnabled() && /\.csv$/i.test(file.name)) {
        const result = await sampleImportPreview(file);
        setSample(true);
        setPreview(result);
        return result;
      }
      setErrors(errorMessages(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function toMapping() {
    const result = await loadPreview();
    if (!result) return;
    setMapping({ ...result.suggestedMapping });
    setStep(1);
  }

  async function toPreview() {
    const missing = IMPORT_TARGETS.filter((t) => t.required && !mapping[t.key]);
    if (missing.length) {
      setErrors([`Map these required fields first: ${missing.map((t) => t.label).join(', ')}.`]);
      return;
    }
    if (!sample) {
      const result = await loadPreview(mapping);
      if (!result) return;
    }
    setErrors([]);
    setStep(2);
  }

  async function saveMapping() {
    const name = mappingName.trim();
    if (!name) return;
    const entry = { name, mapping };
    try {
      const saved = sample ? entry : await saveImportMapping(entry);
      setSavedMappings((all) => [...all.filter((m) => m.name !== name), saved]);
      setMappingSaved(`Saved mapping “${name}”.`);
      setMappingName('');
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function startJob() {
    if (!file || !preview) return;
    setBusy(true);
    setErrors([]);
    try {
      if (sample) {
        setJobId('sample-job');
        setJob({ status: 'queued', total: preview.rowCount, created: 0, duplicates: 0, failed: 0 });
      } else {
        const previewId = preview.previewId ?? preview.jobId;
        const started = await startImportJob(previewId ? { previewId } : { file }, mapping);
        setJobId(started.jobId);
        setJob({ status: 'queued', total: preview.rowCount, created: 0, duplicates: 0, failed: 0 });
      }
      setStep(3);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  // Poll the job until it is done or failed (GET /v1/orders/import/jobs/:id).
  useEffect(() => {
    if (step !== 3 || !jobId) return;
    let active = true;
    const timer = setInterval(() => {
      if (sample) {
        setJob((current) => {
          if (!current || !preview) return current;
          const badRows = new Set(preview.errors.map((e) => e.row)).size;
          const done = Math.min(
            current.total,
            current.created + current.failed + Math.max(1, Math.ceil(current.total / 4)),
          );
          const failed = Math.min(badRows, done);
          const next: ImportJob = {
            ...current,
            status: done >= current.total ? 'done' : 'running',
            created: done - failed,
            failed,
          };
          return next;
        });
        return;
      }
      getImportJob(jobId)
        .then((value) => active && setJob(value))
        .catch((error: unknown) => {
          if (!active) return;
          setErrors(errorMessages(error));
          clearInterval(timer);
        });
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [step, jobId, sample, preview]);

  useEffect(() => {
    if (step === 3 && job && (job.status === 'done' || job.status === 'failed')) setStep(4);
  }, [step, job]);

  async function downloadErrors() {
    if (!jobId) return;
    if (sample && preview) {
      saveText(
        [
          'row,field,message',
          ...preview.errors.map((e) => `${e.row},${e.field},"${e.message}"`),
        ].join('\n'),
        'import-errors.csv',
      );
      return;
    }
    try {
      await downloadImportErrors(jobId);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function template(format: 'csv' | 'xlsx') {
    try {
      await downloadImportTemplate(format);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  function restart() {
    setStep(0);
    setFile(null);
    setPreview(null);
    setJob(null);
    setJobId(null);
    setMapping({});
    setErrors([]);
    setSample(false);
  }

  const errorRows = new Set(preview?.errors.map((e) => e.row) ?? []);
  const processed = job ? job.created + job.duplicates + job.failed : 0;
  const percent = job && job.total ? Math.round((processed / job.total) * 100) : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import orders</h1>
          <p>
            Upload a CSV or Excel file with one row per item; rows with the same order number form
            one order.
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => void template('xlsx')}>
            Download Excel template
          </button>
          <button type="button" onClick={() => void template('csv')}>
            CSV template
          </button>
        </div>
      </div>

      <ol className="wizard-steps" aria-label="Import steps">
        {STEPS.map((name, index) => (
          <li
            key={name}
            aria-current={index === step ? 'step' : undefined}
            className={index < step ? 'done' : index === step ? 'current' : undefined}
          >
            <span className="step-no">{index + 1}</span> {name}
          </li>
        ))}
      </ol>

      {sample && (
        <SampleBanner>
          The import service did not answer, so this preview was read in your browser and the import
          is simulated. No orders are created.
        </SampleBanner>
      )}
      {errors.length > 0 && <ErrorList errors={errors} />}

      {step === 0 && (
        <div className="cols">
          <section className="card">
            <div
              className={`dropzone${over ? ' over' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={onDrop}
            >
              <strong>
                {file ? file.name : 'Drop a CSV or Excel file here or click to browse'}
              </strong>
              <span className="muted">
                {file ? `${(file.size / 1024).toFixed(1)} KB` : 'Up to 5,000 rows'}
              </span>
              <input
                ref={input}
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Order file"
                hidden
                onChange={(e) => choose(e.target.files?.[0])}
              />
            </div>
            <div className="toolbar row-gap">
              <span className="faint">Re-uploading the same file will not create duplicates.</span>
              <button
                type="button"
                className="primary"
                disabled={!file || busy}
                onClick={() => void toMapping()}
              >
                {busy ? 'Reading file…' : 'Next: map columns'}
              </button>
            </div>
          </section>
          <section className="card">
            <h2>How it works</h2>
            <ol className="steps row-gap">
              <li>Upload your file, or start from the template.</li>
              <li>Match your columns to order fields; save the mapping to reuse it.</li>
              <li>Check the first 20 rows and any problems found.</li>
              <li>
                Run the import. Valid orders are created as Received with source “import”; problems
                go to an errors file with row numbers.
              </li>
            </ol>
          </section>
        </div>
      )}

      {step === 1 && preview && (
        <section className="card" aria-label="Column mapping">
          <div className="card-head">
            <h2>Map columns</h2>
            <span className="card-sub">
              {preview.columns.length} columns · {preview.rowCount} rows in {file?.name}
            </span>
          </div>
          {savedMappings.length > 0 && (
            <label className="row-gap">
              Use a saved mapping
              <select
                aria-label="Saved mapping"
                defaultValue=""
                onChange={(e) => {
                  const chosen = savedMappings.find((m) => m.name === e.target.value);
                  if (chosen)
                    setMapping(
                      Object.fromEntries(
                        Object.entries(chosen.mapping).filter(([, col]) =>
                          preview.columns.includes(col),
                        ),
                      ),
                    );
                }}
              >
                <option value="">Choose…</option>
                {savedMappings.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="mapping-grid">
            {IMPORT_TARGETS.map((target) => (
              <label key={target.key}>
                {target.label}
                {target.required && <span className="danger"> *</span>}
                <select
                  aria-label={`Column for ${target.label}`}
                  value={mapping[target.key] ?? ''}
                  onChange={(e) => {
                    const next = { ...mapping };
                    if (e.target.value) next[target.key] = e.target.value;
                    else delete next[target.key];
                    setMapping(next);
                  }}
                >
                  <option value="">— Not in file —</option>
                  {preview.columns.map((column) => (
                    <option key={column} value={column}>
                      {column}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="toolbar row-gap">
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void saveMapping();
              }}
            >
              <input
                aria-label="Mapping name"
                placeholder="Name this mapping"
                value={mappingName}
                maxLength={60}
                onChange={(e) => setMappingName(e.target.value)}
              />
              <button type="submit" disabled={!mappingName.trim()}>
                Save mapping
              </button>
              {mappingSaved && <span className="faint">{mappingSaved}</span>}
            </form>
            <div className="actions">
              <button type="button" onClick={() => setStep(0)}>
                Back
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void toPreview()}
              >
                {busy ? 'Checking…' : 'Next: preview'}
              </button>
            </div>
          </div>
        </section>
      )}

      {step === 2 && preview && (
        <section className="card" aria-label="Import preview">
          <div className="summary-tiles">
            <div>
              <span className="muted">Rows in file</span>
              <b>{preview.rowCount}</b>
            </div>
            <div>
              <span className="muted">Rows with problems</span>
              <b>{errorRows.size}</b>
            </div>
            <div>
              <span className="muted">Mapped fields</span>
              <b>{Object.keys(mapping).length}</b>
            </div>
          </div>
          {preview.errors.length > 0 && (
            <div className="errors row-gap" role="alert">
              <ul>
                {preview.errors.slice(0, 50).map((e, i) => (
                  <li key={`${e.row}-${e.field}-${i}`}>
                    Row {e.row}, {e.field}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h3 className="row-gap">First {Math.min(20, preview.sampleRows.length)} rows</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  {IMPORT_TARGETS.filter((t) => mapping[t.key]).map((t) => (
                    <th key={t.key}>{t.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sampleRows.slice(0, 20).map((row, i) => (
                  <tr key={i} className={errorRows.has(i + 2) ? 'row-error' : undefined}>
                    <td className="muted">{i + 2}</td>
                    {IMPORT_TARGETS.filter((t) => mapping[t.key]).map((t) => (
                      <td key={t.key}>{cell(row, preview.columns, mapping[t.key])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="toolbar row-gap">
            <span className="faint">
              Rows with problems are skipped and listed in the errors file.
            </span>
            <div className="actions">
              <button type="button" onClick={() => setStep(1)}>
                Back
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void startJob()}
              >
                {busy ? 'Starting…' : 'Start import'}
              </button>
            </div>
          </div>
        </section>
      )}

      {step === 3 && job && (
        <section className="card" aria-label="Import progress">
          <h2>Importing…</h2>
          <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Import progress"
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          <p className="muted">
            {processed} of {job.total} rows processed ·{' '}
            {job.status === 'queued' ? 'waiting to start' : 'running'}
          </p>
        </section>
      )}

      {step === 4 && job && (
        <section className="card" aria-label="Import result">
          <div className="card-head">
            <h2>{job.status === 'failed' ? 'Import stopped' : 'Import finished'}</h2>
            <Link to="/orders/all?source=import">View imported orders</Link>
          </div>
          <div className="summary-tiles">
            <div>
              <span className="muted">Rows</span>
              <b>{job.total}</b>
            </div>
            <div>
              <span className="muted">Orders created</span>
              <b>{job.created}</b>
            </div>
            <div>
              <span className="muted">Already imported</span>
              <b>{job.duplicates}</b>
            </div>
            <div>
              <span className="muted">Failed</span>
              <b>{job.failed}</b>
            </div>
          </div>
          <div className="toolbar row-gap">
            {job.failed > 0 ? (
              <button type="button" onClick={() => void downloadErrors()}>
                Download errors file
              </button>
            ) : (
              <span className="faint">No errors.</span>
            )}
            <button type="button" className="primary" onClick={restart}>
              Import another file
            </button>
          </div>
        </section>
      )}
    </>
  );
}
