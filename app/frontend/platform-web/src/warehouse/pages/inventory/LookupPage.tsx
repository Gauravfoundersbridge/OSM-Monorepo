import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { useLazyLookupQuery } from '../../api/warehouseApi';
import type { LookupResult } from '../../api/types';
import { EmptyState, PageHeader, StatusBadge } from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatDateTime, formatQty } from '../page-utils';
import { InventoryNav } from './InventoryKit';

const KIND_LABEL: Record<LookupResult['kind'], string> = {
  sku: 'Product',
  bin: 'Bin',
  putaway_label: 'Put-away label',
  grn: 'Receipt (GRN)',
  expectation: 'Expected receipt',
  unknown: 'Not recognised',
};

/**
 * Scan anything (P6-BE-05 Lookup, the web twin of the floor app's Lookup screen): product
 * barcodes incl. GS1 (GTIN, batch, expiry, serial), bins, put-away labels, GRN and PO numbers.
 * Quantities only, no stock value. A keyboard-wedge scanner works in the box (Enter submits).
 */
export function LookupPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Lookup"
        subtitle="Scan or type any barcode: product, bin, put-away label, GRN or PO number."
        crumbs={[{ label: 'Inventory', to: '/warehouse/inventory/stock' }, { label: 'Lookup' }]}
      />
      <InventoryNav />
      <RequireLocation>{(locationId) => <Lookup locationId={locationId} />}</RequireLocation>
    </>
  );
}

function Lookup({ locationId }: { locationId: string }): JSX.Element {
  // `?code=` (from the top-bar search) looks the code up straight away.
  const [params] = useSearchParams();
  const initial = params.get('code')?.trim() ?? '';
  const [code, setCode] = useState(initial);
  const [run, result] = useLazyLookupQuery();
  useEffect(() => {
    if (initial) void run({ locationId, code: initial });
  }, [initial, locationId, run]);
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (code.trim()) void run({ locationId, code: code.trim() });
  };
  const data = result.data;
  return (
    <>
      <form className="wms-card wms-lookup" onSubmit={submit} role="search">
        <label htmlFor="wms-lookup-code" className="wms-section-title">
          Scan or type a code
        </label>
        <div className="wms-row-actions">
          <input
            id="wms-lookup-code"
            autoFocus
            autoComplete="off"
            value={code}
            placeholder="e.g. 8901234567890, A-01-01-01, (01)…(10)…"
            onChange={(e) => setCode(e.target.value)}
          />
          <button type="submit" className="wms-btn primary" disabled={result.isFetching}>
            {result.isFetching ? 'Looking…' : 'Look up'}
          </button>
        </div>
      </form>
      {result.error && (
        <p className="wms-field-error">{(result.error as { message?: string }).message}</p>
      )}
      {data && <ResultView data={data} />}
    </>
  );
}

function ResultView({ data }: { data: LookupResult }): JSX.Element {
  const gs1 = data.scan.gs1;
  return (
    <>
      <section className="wms-card">
        <h2>
          {KIND_LABEL[data.kind]} <span className="wms-muted">· {data.scan.raw}</span>
        </h2>
        <dl className="wms-dl">
          <dt>Read as</dt>
          <dd>{data.scan.symbology.toUpperCase()}</dd>
          {gs1?.gtin && (
            <>
              <dt>GTIN</dt>
              <dd>{gs1.gtin}</dd>
            </>
          )}
          {gs1?.batch && (
            <>
              <dt>Batch</dt>
              <dd>{gs1.batch}</dd>
            </>
          )}
          {gs1?.expiry && (
            <>
              <dt>Expiry</dt>
              <dd>{gs1.expiry}</dd>
            </>
          )}
          {gs1?.serial && (
            <>
              <dt>Serial</dt>
              <dd>{gs1.serial}</dd>
            </>
          )}
          {data.sku && (
            <>
              <dt>SKU</dt>
              <dd>
                <Link to={`/warehouse/catalogue/skus/${data.sku.id}`}>
                  {data.sku.code} · {data.sku.name}
                </Link>
                {data.sku.barcodeKind && data.sku.barcodeKind !== 'unit' && (
                  <>
                    {' '}
                    ({data.sku.barcodeKind} of {data.sku.qtyPer})
                  </>
                )}
              </dd>
            </>
          )}
          {data.bin && (
            <>
              <dt>Bin</dt>
              <dd>
                {data.bin.code} · zone {data.bin.zone} <StatusBadge status={data.bin.status} />
                {data.bin.capacityUnits !== null && (
                  <>
                    {' '}
                    · {formatQty(data.bin.usedUnits)} / {formatQty(data.bin.capacityUnits)} units
                  </>
                )}
              </dd>
            </>
          )}
          {data.task && (
            <>
              <dt>Put-away</dt>
              <dd>
                {data.task.sku} · {formatQty(data.task.qtyDone)} of {formatQty(data.task.qty)} done
                · to {data.task.suggestedBin ?? 'any bin'} <StatusBadge status={data.task.status} />
              </dd>
            </>
          )}
          {data.grn && (
            <>
              <dt>Receipt</dt>
              <dd>
                <Link to={`/warehouse/inbound/grns/${data.grn.id}`}>{data.grn.grnNo}</Link>{' '}
                <StatusBadge status={data.grn.status} />
              </dd>
            </>
          )}
          {data.expectation && (
            <>
              <dt>Expected receipt</dt>
              <dd>
                <Link to={`/warehouse/inbound/expected/${data.expectation.id}`}>
                  {data.expectation.expectationNo}
                </Link>{' '}
                ({data.expectation.referenceNo}) <StatusBadge status={data.expectation.status} />
              </dd>
            </>
          )}
        </dl>
        {data.kind === 'unknown' && (
          <EmptyState title="Nothing matches this code">
            Check the barcode, or add it to a SKU from Edit SKU.
          </EmptyState>
        )}
      </section>
      {(data.positions?.length ?? 0) + (data.contents?.length ?? 0) > 0 && (
        <section className="wms-card">
          <h2>{data.positions ? 'Where it is' : 'What is in this bin'}</h2>
          <table className="wms-table" aria-label="Stock">
            <thead>
              <tr>
                <th>{data.positions ? 'Bin' : 'SKU'}</th>
                <th>State</th>
                <th>Batch</th>
                <th className="num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {(data.positions ?? []).map((p, i) => (
                <tr key={`p${i}`}>
                  <td>{p.bin ?? 'unbinned'}</td>
                  <td>
                    <StatusBadge status={p.state} />
                  </td>
                  <td>{p.batchNo ?? '—'}</td>
                  <td className="num">{formatQty(p.qty)}</td>
                </tr>
              ))}
              {(data.contents ?? []).map((c, i) => (
                <tr key={`c${i}`}>
                  <td>
                    {c.sku} · {c.name}
                  </td>
                  <td>
                    <StatusBadge status={c.state} />
                  </td>
                  <td>{c.batchNo ?? '—'}</td>
                  <td className="num">{formatQty(c.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {(data.recent?.length ?? 0) > 0 && (
        <section className="wms-card">
          <h2>Recent movements</h2>
          <table className="wms-table" aria-label="Recent movements">
            <thead>
              <tr>
                <th>When</th>
                <th>Reason</th>
                <th>SKU</th>
                <th>From → to</th>
                <th className="num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {data.recent!.map((r, i) => (
                <tr key={i}>
                  <td>{formatDateTime(r.occurredAt)}</td>
                  <td>{r.reason}</td>
                  <td>{r.sku}</td>
                  <td>
                    {r.fromBin ?? '—'} → {r.toBin ?? '—'}
                  </td>
                  <td className="num">{formatQty(r.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
