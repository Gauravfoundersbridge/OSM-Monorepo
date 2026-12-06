import { DragEvent, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { downloadImportTemplate, errorMessages, importOrdersCsv } from './api';
import { ImportSummary } from './types';

const OUTCOME_LABEL = { created: 'Created', duplicate: 'Already imported', failed: 'Failed' };

export function ImportOrdersPage(): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  function choose(next: File | undefined) {
    setErrors([]);
    setSummary(null);
    if (!next) return;
    if (!/\.csv$/i.test(next.name)) {
      setErrors(['Choose a .csv file']);
      return;
    }
    setFile(next);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  }

  async function upload() {
    if (!file) return;
    setUploading(true);
    setErrors([]);
    try {
      setSummary(await importOrdersCsv(file));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setUploading(false);
    }
  }

  async function template() {
    try {
      await downloadImportTemplate();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import orders from CSV</h1>
          <p>
            Create many orders at once. Each row is one item; rows with the same order number form
            one order.
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={template}>
            Download template
          </button>
        </div>
      </div>

      {errors.length > 0 && <ErrorList errors={errors} />}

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
            <strong>{file ? file.name : 'Drop a CSV file here or click to browse'}</strong>
            <span className="muted">
              {file
                ? `${(file.size / 1024).toFixed(1)} KB`
                : 'Up to 2 MB, 5,000 rows, 1,000 orders'}
            </span>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file"
              hidden
              onChange={(e) => choose(e.target.files?.[0])}
            />
          </div>
          <div className="toolbar row-gap">
            <span className="faint">Re-uploading the same file will not create duplicates.</span>
            <button
              type="button"
              className="primary"
              disabled={!file || uploading}
              onClick={upload}
            >
              {uploading ? 'Importing…' : 'Import orders'}
            </button>
          </div>
        </section>
        <section className="card">
          <h2>How it works</h2>
          <ol className="steps row-gap">
            <li>Download the template and fill one row per item.</li>
            <li>
              Required: order_number, payment_mode (prepaid/cod), customer name and 10-digit mobile,
              address, city, state, 6-digit pincode, sku, item name, quantity, unit price.
            </li>
            <li>Upload. Valid orders are created; problems are listed by line number.</li>
          </ol>
        </section>
      </div>

      {summary && (
        <section className="card row-gap" aria-label="Import results">
          <div className="card-head">
            <h2>Import results</h2>
            <Link to="/orders/all">View all orders</Link>
          </div>
          <div className="summary-tiles">
            <div>
              <span className="muted">Rows read</span>
              <b>{summary.totalRows}</b>
            </div>
            <div>
              <span className="muted">Orders created</span>
              <b>{summary.created}</b>
            </div>
            <div>
              <span className="muted">Already imported</span>
              <b>{summary.duplicates}</b>
            </div>
            <div>
              <span className="muted">Failed</span>
              <b>{summary.failed}</b>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order number</th>
                  <th>File lines</th>
                  <th>Result</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {summary.results.map((result) => (
                  <tr key={`${result.orderNumber}-${result.lines[0]}`}>
                    <td className="mono">
                      {result.orderId ? (
                        <Link to={`/orders/${result.orderId}`}>{result.orderNumber}</Link>
                      ) : (
                        result.orderNumber || '—'
                      )}
                    </td>
                    <td className="muted">{result.lines.join(', ')}</td>
                    <td>
                      <span className={`badge ${result.outcome}`}>
                        {OUTCOME_LABEL[result.outcome]}
                      </span>
                    </td>
                    <td className={result.errors ? 'danger' : 'muted'}>
                      {result.errors ? result.errors.join('; ') : 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
