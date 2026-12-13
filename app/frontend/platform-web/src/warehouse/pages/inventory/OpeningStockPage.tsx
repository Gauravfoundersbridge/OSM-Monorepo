import { ChangeEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOpeningBalanceMutation } from '../../api/warehouseApi';
import type { OpeningLine, OpeningResult } from '../../api/types';
import { Checkbox, KpiCard, PageHeader, PermissionGate, useToast } from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatPaise, formatQty, readFileText } from '../page-utils';
import { InventoryNav } from './InventoryKit';
import {
  CsvRowError,
  OPENING_CSV_TEMPLATE,
  parseOpeningCsv,
  serverErrors,
} from './opening-stock-utils';

/**
 * Opening stock upload (go-live, Unicommerce "Inventory upload"): template → upload → check
 * (a full posting that is rolled back) → post. One posting, all-or-nothing, on the ledger as
 * `opening_balance`. Uses the P3 opening-balance API; the screen is an addition beyond Spec 2.
 */
export function OpeningStockPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Opening stock"
        subtitle="Load the stock you already hold when you start using the system, by SKU, bin and batch."
        crumbs={[
          { label: 'Inventory', to: '/warehouse/inventory/stock' },
          { label: 'Opening stock' },
        ]}
      />
      <InventoryNav />
      <PermissionGate
        permission="wms.stock.adjust"
        fallback={<p className="wms-muted">Your role cannot load opening stock.</p>}
      >
        <RequireLocation>{(locationId) => <Uploader locationId={locationId} />}</RequireLocation>
      </PermissionGate>
    </>
  );
}

function Uploader({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const [post, postState] = useOpeningBalanceMutation();
  const [fileName, setFileName] = useState('');
  const [lines, setLines] = useState<OpeningLine[]>([]);
  const [errors, setErrors] = useState<CsvRowError[]>([]);
  const [checked, setChecked] = useState(false);
  const [forceCapacity, setForceCapacity] = useState(false);
  const [documentId, setDocumentId] = useState('');
  const [done, setDone] = useState<OpeningResult | null>(null);

  const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);
  const totalValue = lines.reduce(
    (sum, l) => sum + BigInt(l.unitCostPaise) * BigInt(Math.round(l.qty * 1000)),
    0n,
  );

  const onFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    setChecked(false);
    setDone(null);
    setLines([]);
    setErrors([]);
    if (!file) return;
    setFileName(file.name);
    // One document id per file, so a double-click on "Post" cannot post twice.
    setDocumentId(
      `OPEN-${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`,
    );
    const parsed = parseOpeningCsv(await readFileText(file));
    setLines(parsed.lines);
    setErrors(parsed.errors);
  };

  const send = async (dryRun: boolean): Promise<void> => {
    const result = await post({
      locationId,
      documentId,
      dryRun,
      forceCapacity: forceCapacity || undefined,
      lines,
    });
    if ('error' in result) {
      setChecked(false);
      setErrors(serverErrors((result.error as { message: string }).message));
      toast('The file has problems; see the list below', 'error');
      return;
    }
    if (dryRun) {
      setChecked(true);
      setErrors([]);
      toast('File checked: ready to post', 'success');
      return;
    }
    setDone(result.data);
    toast(`Opening stock posted: ${result.data.lines} lines`, 'success');
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(OPENING_CSV_TEMPLATE)}`;

  if (done)
    return (
      <section className="wms-card">
        <h2>Opening stock posted</h2>
        <p>
          Posted <strong>{formatQty(done.lines)}</strong> lines from {fileName}
          {done.batchesCreated > 0 && <> and created {formatQty(done.batchesCreated)} batches</>}.
          Reference <code>{documentId}</code>.
        </p>
        <div className="wms-form-actions">
          <Link className="wms-btn" to="/warehouse/inventory/ledger">
            View in ledger
          </Link>
          <Link className="wms-btn primary" to="/warehouse/inventory/stock">
            View stock
          </Link>
        </div>
      </section>
    );

  return (
    <>
      <section className="wms-card">
        <h2>1. Prepare the file</h2>
        <p>
          <a className="wms-btn" href={template} download="opening-stock-template.csv">
            Download template
          </a>
        </p>
        <ul className="wms-muted">
          <li>
            Required: <code>sku_code</code>, <code>qty</code>, <code>unit_cost</code> (rupees per
            unit, for stock value).
          </li>
          <li>
            <code>bin_code</code>: where the stock sits now. Leave empty to keep it unbinned.
          </li>
          <li>
            Batch-tracked SKUs need <code>batch_no</code>; expiry-tracked ones also{' '}
            <code>expires_on</code> (YYYY-MM-DD). New batches are created for you.
          </li>
          <li>
            <code>state</code>: available (default), received, qc_hold, damaged or returned.
          </li>
        </ul>
      </section>

      <section className="wms-card">
        <h2>2. Upload and check</h2>
        <label className="wms-field">
          CSV file
          <input type="file" accept=".csv,text/csv" onChange={onFile} />
        </label>
        <Checkbox
          label="Allow bins to go over capacity (recorded on the posting)"
          checked={forceCapacity}
          onChange={(e) => {
            setForceCapacity(e.target.checked);
            setChecked(false);
          }}
        />
        <div className="wms-form-actions">
          <button
            type="button"
            className="wms-btn primary"
            disabled={!lines.length || errors.length > 0 || postState.isLoading}
            onClick={() => void send(true)}
          >
            {postState.isLoading && !checked ? 'Checking…' : 'Check file'}
          </button>
        </div>
      </section>

      {(errors.length > 0 || lines.length > 0) && (
        <section className="wms-card">
          <h2>3. Review and post</h2>
          <div className="wms-grid">
            <KpiCard label="Lines" value={formatQty(lines.length)} />
            <KpiCard label="Units" value={formatQty(totalQty)} />
            <KpiCard label="Value" value={formatPaise(String(totalValue / 1000n))} />
            <KpiCard
              label="Result"
              value={
                errors.length ? 'Fix and re-upload' : checked ? 'Ready to post' : 'Not checked'
              }
            />
          </div>
          {errors.length > 0 && (
            <table className="wms-table" aria-label="Upload errors">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>Column</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {errors.map((e, i) => (
                  <tr key={i}>
                    <td className="num">{e.row || '—'}</td>
                    <td>{e.field}</td>
                    <td>{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="wms-form-actions">
            <button
              type="button"
              className="wms-btn primary"
              disabled={!checked || errors.length > 0 || postState.isLoading}
              onClick={() => void send(false)}
            >
              {postState.isLoading ? 'Posting…' : `Post ${formatQty(lines.length)} lines`}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
