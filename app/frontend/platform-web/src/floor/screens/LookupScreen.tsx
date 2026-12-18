import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { findBin, findSku } from '../lib/barcode';
import type { LookupResult } from '../lib/types';
import { useFeedback } from '../lib/use-feedback';

type Row = Record<string, unknown>;

function Table({ rows, cols }: { rows: Row[]; cols: [string, string][] }) {
  if (!rows.length) return <p className="fl-empty">None.</p>;
  return (
    <table className="fl-table">
      <thead>
        <tr>
          {cols.map(([, label]) => (
            <th key={label}>{label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {cols.map(([key]) => (
              <td key={key}>{r[key] === null || r[key] === undefined ? '—' : String(r[key])}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const RECENT: [string, string][] = [
  ['occurredAt', 'When'],
  ['reason', 'Reason'],
  ['sku', 'SKU'],
  ['qty', 'Qty'],
  ['fromBin', 'From'],
  ['toBin', 'To'],
];

/**
 * Lookup (task.md §11): scan anything → what it is, where, quantities, recent movements. No
 * valuation. Offline it names the item or bin from the cached masters, without quantities.
 */
export function LookupScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  const fb = useFeedback();
  const [result, setResult] = useState<LookupResult | null>(null);
  const [offlineHit, setOfflineHit] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const onScan = async (scanned: string) => {
    setCode(scanned);
    setOfflineHit(null);
    try {
      const res = await f.api.lookup(scanned);
      setResult(res);
      fb.give(res.kind === 'unknown' ? 'error' : 'success');
    } catch (error) {
      f.handleError(error);
      setResult(null);
      if (!isOffline(error)) return fb.give('error', floorErrorMessage(error));
      const sku = findSku(f.boot?.masters.skus ?? [], scanned);
      const bin = findBin(f.boot?.masters.bins ?? [], scanned);
      setOfflineHit(
        sku
          ? `Item ${sku.sku.code} · ${sku.sku.name} (${sku.barcodeKind}, ${sku.qtyPer} per scan)`
          : bin
            ? `Bin ${bin.code} · zone ${bin.zone} (${bin.zoneKind}) · ${bin.status}`
            : 'Not found on this device',
      );
      fb.give(sku || bin ? 'warning' : 'error', 'Offline: quantities need a connection.');
    }
  };

  return (
    <Screen title="Lookup" onBack={() => navigate('/floor')} flash={fb.flash}>
      <ScanInput prompt="Scan anything" onScan={(c) => void onScan(c)} />
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
      {offlineHit && <p className="fl-big">{offlineHit}</p>}
      {result?.kind === 'unknown' && <p className="fl-big">Nothing here matches {code}.</p>}
      {result?.kind === 'sku' && (
        <>
          <div className="fl-card">
            <h2>
              {String(result.sku.code)} <small>{String(result.sku.name)}</small>
            </h2>
            <p className="fl-hint">
              {String(result.sku.uom ?? '')} · {String(result.sku.status ?? '')}
            </p>
          </div>
          <h3>Where</h3>
          <Table
            rows={result.positions}
            cols={[
              ['bin', 'Bin'],
              ['state', 'State'],
              ['batchNo', 'Batch'],
              ['expiresOn', 'Expiry'],
              ['qty', 'Qty'],
            ]}
          />
          <h3>Recent movements</h3>
          <Table rows={result.recent} cols={RECENT} />
        </>
      )}
      {result?.kind === 'bin' && (
        <>
          <div className="fl-card">
            <h2>
              Bin {String(result.bin.code)} <small>zone {String(result.bin.zone)}</small>
            </h2>
            <p className="fl-hint">
              {String(result.bin.status)}
              {result.bin.blockReason ? ` · ${String(result.bin.blockReason)}` : ''}
              {result.bin.capacityUnits
                ? ` · ${String(result.bin.usedUnits)} / ${String(result.bin.capacityUnits)} units`
                : ''}
            </p>
          </div>
          <h3>Contents</h3>
          <Table
            rows={result.contents}
            cols={[
              ['sku', 'SKU'],
              ['state', 'State'],
              ['batchNo', 'Batch'],
              ['expiresOn', 'Expiry'],
              ['qty', 'Qty'],
            ]}
          />
          <h3>Recent movements</h3>
          <Table rows={result.recent} cols={RECENT} />
        </>
      )}
      {result?.kind === 'putaway_label' && (
        <div className="fl-card">
          <h2>Put-away label {String(result.task.labelNo)}</h2>
          <p>
            {String(result.task.sku)} · {String(result.task.qtyDone)} / {String(result.task.qty)}{' '}
            placed · {String(result.task.status)}
          </p>
          <p className="fl-hint">
            From {String(result.task.fromBin)} →{' '}
            {String(result.task.suggestedBin ?? 'no suggestion')}
          </p>
        </div>
      )}
      {result?.kind === 'grn' && (
        <div className="fl-card">
          <h2>GRN {String(result.grn.grnNo)}</h2>
          <p>
            {String(result.grn.vendorName ?? '')} · {String(result.grn.status)}
          </p>
        </div>
      )}
      {result?.kind === 'expectation' && (
        <div className="fl-card">
          <h2>Expected receipt {String(result.expectation.expectationNo)}</h2>
          <p>
            {String(result.expectation.vendorName ?? '')} · {String(result.expectation.status)} ·
            expected {String(result.expectation.expectedOn)}
          </p>
        </div>
      )}
    </Screen>
  );
}
