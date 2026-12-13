import { useEffect, useMemo, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { loadLocations, withSample } from '../couriers/data';
import { errorMessages } from '../orders/api';
import { SampleBanner } from '../orders/shared';
import { Location } from '../orders/types';
import { listStockStub, saveStockStub } from './api';
import { sampleSaveStockStub, sampleStockStub } from './sampleAllocation';
import { StockStubRow } from './types';

const key = (r: { locationId: string; skuId: string }) => `${r.locationId}|${r.skuId}`;

/**
 * WMS stand-in stock (design note 06): allocation reserves against these numbers until the
 * Warehouse module's stock API replaces them. Not a warehouse screen.
 */
export function StockStubPage(): JSX.Element {
  const [rows, setRows] = useState<StockStubRow[] | null>(null);
  const [sample, setSample] = useState(false);
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState('');
  const [search, setSearch] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    withSample(listStockStub, sampleStockStub)
      .then((loaded) => {
        setRows(loaded.items);
        setSample(loaded.sample);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
    loadLocations()
      .then((loaded) => setLocations(loaded.items))
      .catch(() => undefined);
  }, []);

  const locationName = (r: StockStubRow) =>
    r.locationName ??
    locations.find((l) => l.id === r.locationId)?.name ??
    r.locationId.slice(0, 8);

  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!locationId || r.locationId === locationId) &&
          (!search || r.skuCode.toLowerCase().includes(search.toLowerCase())),
      ),
    [rows, locationId, search],
  );

  const changed = Object.entries(edits).filter(([k, v]) => {
    const row = rows?.find((r) => key(r) === k);
    return row && v.trim() !== '' && Number(v) !== row.onHand;
  });
  const invalid = changed.some(([k, v]) => {
    const row = rows?.find((r) => key(r) === k);
    return !Number.isInteger(Number(v)) || Number(v) < (row?.reserved ?? 0);
  });

  async function save() {
    const payload = changed.map(([k, v]) => {
      const [loc, sku] = k.split('|');
      return { locationId: loc, skuId: sku, onHand: Number(v) };
    });
    setBusy(true);
    setErrors([]);
    try {
      const saved = sample ? sampleSaveStockStub(payload) : await saveStockStub(payload);
      setRows(saved.length ? saved : await listStockStub());
      setEdits({});
      setMessage(`${payload.length} stock row(s) updated.`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Stand-in until WMS</span>
          <h1>Stock (WMS stand-in)</h1>
          <p>
            Allocation reserves stock against these numbers until the Warehouse module provides
            stock and reservations. Edit on-hand only; reserved comes from allocations.
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!changed.length || invalid || busy}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : `Save${changed.length ? ` (${changed.length})` : ''}`}
          </button>
        </div>
      </div>
      <div className="sample-banner stub-banner" role="note">
        <strong>Stand-in until WMS.</strong> This screen and its tables are dropped when the
        Warehouse module&apos;s stock API is connected. Use it to set up demo and test stock only.
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <section className="card">
        <div className="filters">
          <input
            type="search"
            aria-label="Search SKU"
            placeholder="Search SKU"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            <option value="">All locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && shown.length === 0 && (
          <div className="empty">
            <strong>No stock rows</strong>
            Run <code>npm run seed:allocation -w order-management-service</code> to add demo stock.
          </div>
        )}
        {shown.length > 0 && (
          <div className="table-wrap">
            <table aria-label="Stock">
              <thead>
                <tr>
                  <th>Location</th>
                  <th>SKU</th>
                  <th className="num">On hand</th>
                  <th className="num">Reserved</th>
                  <th className="num">Available</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const k = key(r);
                  const value = edits[k] ?? String(r.onHand);
                  const bad =
                    edits[k] !== undefined &&
                    (!Number.isInteger(Number(value)) || Number(value) < r.reserved);
                  const onHand = Number.isFinite(Number(value)) ? Number(value) : r.onHand;
                  return (
                    <tr key={k}>
                      <td>{locationName(r)}</td>
                      <td className="mono">{r.skuCode}</td>
                      <td className="num">
                        <input
                          type="number"
                          min={r.reserved}
                          className={`qty-input${bad ? ' invalid' : ''}`}
                          aria-label={`On hand ${r.skuCode} at ${locationName(r)}`}
                          title={bad ? `Cannot be below reserved (${r.reserved})` : undefined}
                          value={value}
                          onChange={(e) => setEdits({ ...edits, [k]: e.target.value })}
                        />
                      </td>
                      <td className="num">{r.reserved}</td>
                      <td className={`num${onHand - r.reserved <= 0 ? ' danger' : ''}`}>
                        {onHand - r.reserved}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
