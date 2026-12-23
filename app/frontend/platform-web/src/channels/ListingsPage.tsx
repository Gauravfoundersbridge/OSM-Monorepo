import '../ndr/ndr.css';
import '../returns/returns.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, searchSkus } from '../orders/api';
import { ago, formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { Sku } from '../orders/types';
import { Dialog, StatusTabs } from '../returns/ui';
import {
  bulkMapListings,
  listChannels,
  listingSuggestions,
  listListings,
  mapListing,
  unmapListing,
  updateListing,
} from './api';
import { isNotFound, scoreLabel } from './helpers';
import { ChannelConnection, Listing, ListingSuggestion, ListingTab } from './types';

const TABS: ListingTab[] = ['all', 'unmapped', 'mapped', 'errors'];
const TAB_LABELS: Record<ListingTab, string> = {
  all: 'All',
  unmapped: 'Unmapped',
  mapped: 'Mapped',
  errors: 'Errors',
};

/** Listings (Build Spec 1 §8.2): channel SKU → master SKU mapping, buffer and sync per listing. */
export function ListingsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as ListingTab | null;
  const tab: ListingTab = tabParam && TABS.includes(tabParam) ? tabParam : 'all';
  const channelId = params.get('channelId') ?? '';
  const q = params.get('q') ?? '';
  const query = useMemo(() => ({ tab, channelId, q }), [tab, channelId, q]);

  const [rows, setRows] = useState<Listing[] | null>(null);
  const [counts, setCounts] = useState<Partial<Record<ListingTab, number>>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [channels, setChannels] = useState<ChannelConnection[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [search, setSearch] = useState(q);
  const [mapping, setMapping] = useState<Listing | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback(() => {
    setRows(null);
    setErrors([]);
    listListings(query)
      .then((page) => {
        setRows(page.items);
        setNextCursor(page.nextCursor);
        setCounts(page.facets?.tab ?? (page.total != null ? { [query.tab]: page.total } : {}));
        setMissing(false);
      })
      .catch((error: unknown) => {
        setRows([]);
        if (isNotFound(error)) setMissing(true);
        else setErrors(errorMessages(error));
      });
  }, [query]);

  useEffect(load, [load]);
  useEffect(() => {
    listChannels()
      .then(setChannels)
      .catch(() => setChannels([]));
  }, []);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await listListings({ ...query, cursor: nextCursor });
      setRows((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const replace = (row: Listing) =>
    setRows((current) => current?.map((r) => (r.id === row.id ? { ...r, ...row } : r)) ?? null);

  async function patch(row: Listing, changes: { buffer?: number | null; syncEnabled?: boolean }) {
    setErrors([]);
    try {
      replace(await updateListing(row.id, changes));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function unmap(row: Listing) {
    setErrors([]);
    try {
      replace(await unmapListing(row.id));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function upload(file: File) {
    setUploading(true);
    setErrors([]);
    setNotice(null);
    try {
      const result = await bulkMapListings(file);
      setNotice(
        `${result.mapped ?? 0} listings mapped${result.failed ? `, ${result.failed} failed` : ''}.`,
      );
      if (result.errors?.length) setErrors(result.errors);
      load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Listings</h1>
          <p>
            Channel SKUs mapped to master SKUs. An order line whose listing is unmapped waits in
            Exceptions; mapping the listing releases it.
          </p>
        </div>
        <div className="actions">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            hidden
            aria-label="Bulk map CSV"
            onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])}
          />
          <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? 'Uploading…' : 'Bulk map by CSV'}
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && <p className="notice">{notice}</p>}
      {missing && (
        <div className="sample-banner" role="note">
          <strong>Not available yet.</strong> The listings service is not running on this server.
        </div>
      )}

      <section className="card">
        <StatusTabs
          label="Listing tabs"
          tabs={TABS}
          labels={TAB_LABELS}
          active={tab}
          counts={counts}
          onChange={(t) => update({ tab: t === 'all' ? '' : t })}
        />
        <div className="filters">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: search.trim() });
            }}
          >
            <input
              type="search"
              aria-label="Search SKU, listing id or title"
              placeholder="Search SKU, listing id or title"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="Channel"
            value={channelId}
            onChange={(e) => update({ channelId: e.target.value })}
          >
            <option value="">All channels</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {!rows && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && !missing && (
          <div className="empty">
            <strong>No listings here</strong>
            Listings are pulled in when a channel is connected.
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label="Listings">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Channel SKU</th>
                  <th>Listing id</th>
                  <th>Title</th>
                  <th>Master SKU</th>
                  <th>Status</th>
                  <th>Fulfilment</th>
                  <th className="num">Price</th>
                  <th className="num">MRP</th>
                  <th className="num">Buffer</th>
                  <th>Sync</th>
                  <th className="num">Last pushed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <td>{l.channelName}</td>
                    <td className="mono">{l.channelSku}</td>
                    <td className="mono">{l.listingId ?? '—'}</td>
                    <td>
                      {l.title}
                      {l.lastError && <div className="error-text">{l.lastError}</div>}
                    </td>
                    <td className="mono">
                      {l.masterSku ?? <span className="spill amber">Unmapped</span>}
                    </td>
                    <td>{l.status}</td>
                    <td>{l.fulfilmentType}</td>
                    <td className="num">
                      {l.pricePaise != null ? formatPaise(l.pricePaise) : '—'}
                    </td>
                    <td className="num">{l.mrpPaise != null ? formatPaise(l.mrpPaise) : '—'}</td>
                    <td className="num">
                      <input
                        type="number"
                        min={0}
                        className="narrow"
                        aria-label={`Buffer for ${l.channelSku}`}
                        defaultValue={l.buffer ?? ''}
                        onBlur={(e) => {
                          const value = e.target.value === '' ? null : Number(e.target.value);
                          if (value !== l.buffer) void patch(l, { buffer: value });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Sync ${l.channelSku}`}
                        checked={l.syncEnabled}
                        disabled={l.fulfilmentType === 'fba' || l.fulfilmentType === 'fbf'}
                        onChange={(e) => void patch(l, { syncEnabled: e.target.checked })}
                      />
                    </td>
                    <td className="num" title={formatDateTime(l.lastPushedAt)}>
                      {l.lastPushedQty ?? '—'}
                      {l.lastPushedAt && <div className="cell-sub">{ago(l.lastPushedAt)}</div>}
                    </td>
                    <td>
                      {l.masterSku ? (
                        <button type="button" className="ghost small" onClick={() => void unmap(l)}>
                          Unmap
                        </button>
                      ) : (
                        <button type="button" className="small" onClick={() => setMapping(l)}>
                          Map
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextCursor && (
          <div className="toolbar">
            <button type="button" onClick={() => void loadMore()}>
              Load more
            </button>
          </div>
        )}
      </section>

      {mapping && (
        <MapListingDialog
          listing={mapping}
          onClose={() => setMapping(null)}
          onMapped={(row) => {
            setMapping(null);
            if (tab === 'unmapped') load();
            else replace(row);
          }}
        />
      )}
    </>
  );
}

/** Map drawer: suggestions (exact code, barcode, title trigram, history) plus SKU search. */
function MapListingDialog({
  listing,
  onClose,
  onMapped,
}: {
  listing: Listing;
  onClose: () => void;
  onMapped: (row: Listing) => void;
}): JSX.Element {
  const [suggestions, setSuggestions] = useState<ListingSuggestion[] | null>(null);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Sku[]>([]);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    listingSuggestions(listing.id)
      .then((s) => {
        setSuggestions(s);
        if (s[0]) setChosen(s[0].sku);
      })
      .catch(() => setSuggestions([]));
  }, [listing.id]);

  useEffect(() => {
    if (search.trim().length < 2) return setResults([]);
    const timer = setTimeout(() => {
      searchSkus(search.trim())
        .then(setResults)
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  async function map() {
    if (!chosen) return setErrors(['Choose a master SKU.']);
    setBusy(true);
    setErrors([]);
    try {
      onMapped(await mapListing(listing.id, chosen));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const option = (sku: string, title: string, hint?: string) => (
    <label key={sku} className="check">
      <input
        type="radio"
        name="master-sku"
        checked={chosen === sku}
        onChange={() => setChosen(sku)}
      />{' '}
      <span className="mono">{sku}</span> · {title}
      {hint && <span className="cell-sub"> {hint}</span>}
    </label>
  );

  return (
    <Dialog
      title={`Map ${listing.channelSku}`}
      wide
      confirmLabel="Map listing"
      busy={busy}
      disabled={!chosen}
      onConfirm={() => void map()}
      onClose={onClose}
    >
      <p className="muted">
        {listing.channelName} · {listing.title}
      </p>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <fieldset>
        <legend>Suggestions</legend>
        {!suggestions && <p className="muted">Loading…</p>}
        {suggestions?.length === 0 && <p className="muted">No suggestions; search below.</p>}
        {suggestions?.map((s) => option(s.sku, s.title, `${scoreLabel(s.score)} · ${s.reason}`))}
      </fieldset>
      <label>
        Search master SKUs
        <input
          type="search"
          value={search}
          placeholder="SKU code or title"
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {results.map((r) => option(r.sku, r.title))}
    </Dialog>
  );
}
