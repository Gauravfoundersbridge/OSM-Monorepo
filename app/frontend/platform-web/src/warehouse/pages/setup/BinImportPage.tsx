import { ChangeEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { useImportBinsMutation } from '../../api/warehouseApi';
import type { ImportReport } from '../../api/types';
import { KpiCard, PageHeader, useToast } from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatQty, readFileText } from '../page-utils';
import { BIN_CSV_TEMPLATE } from './setup-utils';

/** CSV import: upload → validation report (dry run) → confirm → result (task.md P2-FE-04). */
export function BinImportPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Import bins from CSV"
        subtitle="Every row is validated first; nothing is written unless the whole file is clean."
        crumbs={[
          { label: 'Setup', to: '/warehouse/setup' },
          { label: 'Bins', to: '/warehouse/setup/bins' },
          { label: 'Import' },
        ]}
      />
      <RequireLocation>{(locationId) => <Importer locationId={locationId} />}</RequireLocation>
    </>
  );
}

function Importer({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const [run, runState] = useImportBinsMutation();
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [done, setDone] = useState<ImportReport | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    setReport(null);
    setDone(null);
    if (!file) return;
    setFileName(file.name);
    setCsv(await readFileText(file));
  };

  const validate = async (): Promise<void> => {
    const result = await run({ locationId, csv, dryRun: true });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    setReport(result.data);
  };

  const commit = async (): Promise<void> => {
    const result = await run({ locationId, csv, dryRun: false });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    if (!result.data.ok) {
      setReport(result.data);
      toast('The file changed validity; review the errors', 'error');
      return;
    }
    setDone(result.data);
    toast(`${result.data.created} bins imported`, 'success');
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(BIN_CSV_TEMPLATE)}`;

  if (done) {
    return (
      <section className="wms-card">
        <h2>Import complete</h2>
        <p>
          Created <strong>{formatQty(done.created)}</strong> bins from {fileName}.
        </p>
        <div className="wms-form-actions">
          <button
            type="button"
            className="wms-btn"
            onClick={() => {
              setDone(null);
              setReport(null);
              setCsv('');
              setFileName('');
            }}
          >
            Import another file
          </button>
          <Link className="wms-btn primary" to="/warehouse/setup/bins">
            View bins
          </Link>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="wms-card">
        <h2>1. Upload</h2>
        <p className="wms-muted">
          Columns: <code>code, zone, bin_type</code> (required), then{' '}
          <code>
            aisle, rack, shelf, position, pick_sequence, capacity_units, is_pickable, is_receivable,
            barcode
          </code>
          . Zone and bin type are codes.{' '}
          <a href={template} download="bins-template.csv">
            Download template
          </a>
        </p>
        <label className="wms-field">
          CSV file
          <input type="file" accept=".csv,text/csv" onChange={onFile} />
        </label>
        <div className="wms-form-actions">
          <button
            type="button"
            className="wms-btn primary"
            disabled={!csv || runState.isLoading}
            onClick={validate}
          >
            {runState.isLoading && !report ? 'Validating…' : 'Validate'}
          </button>
        </div>
      </section>

      {report && (
        <section className="wms-card">
          <h2>2. Validation report</h2>
          <div className="wms-grid">
            <KpiCard label="Rows" value={formatQty(report.rows)} />
            <KpiCard label="Errors" value={formatQty(report.errors.length)} />
            <KpiCard label="Result" value={report.ok ? 'Ready' : 'Fix and re-upload'} />
          </div>
          {report.errors.length > 0 ? (
            <table className="wms-table" aria-label="Import errors">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>Field</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {report.errors.map((e, i) => (
                  <tr key={i}>
                    <td className="num">{e.row}</td>
                    <td>{e.field}</td>
                    <td>{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>All {formatQty(report.rows)} rows are valid.</p>
          )}
          <div className="wms-form-actions">
            <button
              type="button"
              className="wms-btn primary"
              disabled={!report.ok || runState.isLoading}
              onClick={commit}
            >
              {runState.isLoading ? 'Importing…' : `3. Import ${formatQty(report.rows)} bins`}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
