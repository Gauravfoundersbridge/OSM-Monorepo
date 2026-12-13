import { ChangeEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { useImportSkusMutation } from '../../api/warehouseApi';
import type { ImportReport } from '../../api/types';
import { KpiCard, PageHeader, useToast } from '../../components';
import { usePermission } from '../../components/permissions';
import { formatQty, readFileText } from '../page-utils';
import { SKU_CSV_TEMPLATE } from './sku-form-utils';

/**
 * Product CSV import, Unicommerce-style: download template → upload → check → import.
 * All-or-nothing: nothing is written unless every row is valid. New SKUs only.
 */
export function SkuImportPage(): JSX.Element {
  const toast = useToast();
  const canSeeCost = usePermission('wms.valuation.read');
  const [run, runState] = useImportSkusMutation();
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [done, setDone] = useState<ImportReport | null>(null);

  const reset = (): void => {
    setDone(null);
    setReport(null);
    setCsv('');
    setFileName('');
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    setReport(null);
    setDone(null);
    if (!file) return;
    setFileName(file.name);
    setCsv(await readFileText(file));
  };

  const send = async (dryRun: boolean): Promise<void> => {
    const result = await run({ csv, dryRun });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    if (dryRun || !result.data.ok) {
      setReport(result.data);
      if (!dryRun) toast('Something changed since the check; review the errors', 'error');
      return;
    }
    setDone(result.data);
    toast(`${result.data.created} SKUs imported`, 'success');
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(SKU_CSV_TEMPLATE)}`;
  const crumbs = [
    { label: 'Catalogue', to: '/warehouse/catalogue/skus' },
    { label: 'SKUs', to: '/warehouse/catalogue/skus' },
    { label: 'Import' },
  ];

  if (done)
    return (
      <>
        <PageHeader title="Import products from CSV" crumbs={crumbs} />
        <section className="wms-card">
          <h2>Import complete</h2>
          <p>
            Created <strong>{formatQty(done.created)}</strong> SKUs from {fileName}.
          </p>
          <div className="wms-form-actions">
            <button type="button" className="wms-btn" onClick={reset}>
              Import another file
            </button>
            <Link className="wms-btn primary" to="/warehouse/catalogue/skus">
              View SKUs
            </Link>
          </div>
        </section>
      </>
    );

  return (
    <>
      <PageHeader
        title="Import products from CSV"
        subtitle="Add many SKUs at once. Every row is checked first; nothing is saved unless the whole file is clean."
        crumbs={crumbs}
      />
      <section className="wms-card">
        <h2>1. Prepare the file</h2>
        <p>
          <a className="wms-btn" href={template} download="sku-import-template.csv">
            Download template
          </a>
        </p>
        <ul className="wms-muted">
          <li>
            Required: <code>code</code>, <code>name</code>, <code>category</code>. Codes use A-Z,
            0-9 and dashes; lowercase is turned into uppercase.
          </li>
          <li>
            Prices (<code>mrp</code>
            {canSeeCost && (
              <>
                , <code>standard_cost</code>
              </>
            )}
            ) are in rupees, e.g. <code>899.50</code>. Weight is grams; sizes are millimetres.
          </li>
          <li>
            <code>batch_tracked</code>, <code>expiry_tracked</code>, <code>serial_captured</code>:
            yes or no. Expiry tracking also turns on batch tracking.
          </li>
          <li>
            <code>barcode</code> is the unit barcode. Add more barcodes later from Edit SKU.
          </li>
          {!canSeeCost && <li>Leave standard_cost empty: your role cannot set cost values.</li>}
        </ul>
      </section>

      <section className="wms-card">
        <h2>2. Upload and check</h2>
        <label className="wms-field">
          CSV file
          <input type="file" accept=".csv,text/csv" onChange={onFile} />
        </label>
        <div className="wms-form-actions">
          <button
            type="button"
            className="wms-btn primary"
            disabled={!csv || runState.isLoading}
            onClick={() => void send(true)}
          >
            {runState.isLoading && !report ? 'Checking…' : 'Check file'}
          </button>
        </div>
      </section>

      {report && (
        <section className="wms-card">
          <h2>3. Review and import</h2>
          <div className="wms-grid">
            <KpiCard label="Rows" value={formatQty(report.rows)} />
            <KpiCard label="Problems" value={formatQty(report.errors.length)} />
            <KpiCard label="Result" value={report.ok ? 'Ready to import' : 'Fix and re-upload'} />
          </div>
          {report.errors.length > 0 ? (
            <table className="wms-table" aria-label="Import errors">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>Column</th>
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
              onClick={() => void send(false)}
            >
              {runState.isLoading ? 'Importing…' : `Import ${formatQty(report.rows)} SKUs`}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
