import '../ndr/ndr.css';
import '../returns/returns.css';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { ago, formatDateTime } from '../orders/format';
import { StatusTabs } from '../returns/ui';
import { listChannels, listInventory, listPushLog, pushInventory } from './api';
import { isNotFound } from './helpers';
import { ChannelConnection, InventoryRow, PushLogRow } from './types';

type View = 'stock' | 'log';
const VIEWS: View[] = ['stock', 'log'];
const VIEW_LABELS: Record<View, string> = { stock: 'Per SKU', log: 'Push log' };

/**
 * Inventory sync (Build Spec 1 §8.3): what each channel is told it can sell. Sellable = available
 * minus buffer, floored at 0, capped by the channel max; FBA / FBF listings are never pushed.
 */
export function InventorySyncPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'log' ? 'log' : 'stock';
  const channelId = params.get('channelId') ?? '';
  const q = params.get('q') ?? '';
  const [rows, setRows] = useState<InventoryRow[] | null>(null);
  const [log, setLog] = useState<PushLogRow[] | null>(null);
  const [logCursor, setLogCursor] = useState<string | null>(null);
  const [channels, setChannels] = useState<ChannelConnection[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(q);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const fail = (error: unknown) => {
    if (isNotFound(error)) setMissing(true);
    else setErrors(errorMessages(error));
  };

  const load = useCallback(() => {
    setErrors([]);
    if (view === 'stock') {
      setRows(null);
      listInventory({ channelId, q })
        .then(setRows)
        .catch((error: unknown) => {
          setRows([]);
          fail(error);
        });
    } else {
      setLog(null);
      listPushLog({ channelId })
        .then((page) => {
          setLog(page.items);
          setLogCursor(page.nextCursor);
        })
        .catch((error: unknown) => {
          setLog([]);
          fail(error);
        });
    }
  }, [view, channelId, q]);

  useEffect(load, [load]);
  useEffect(() => {
    listChannels()
      .then(setChannels)
      .catch(() => setChannels([]));
  }, []);

  async function push() {
    setBusy(true);
    setErrors([]);
    setNotice(null);
    try {
      const result = await pushInventory(channelId || undefined);
      setNotice(
        result.queued != null ? `${result.queued} pushes queued.` : 'Push started for the channel.',
      );
      load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function moreLog() {
    if (!logCursor) return;
    try {
      const page = await listPushLog({ channelId, cursor: logCursor });
      setLog((current) => [...(current ?? []), ...page.items]);
      setLogCursor(page.nextCursor);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Inventory sync</h1>
          <p>
            Pushed on every stock change (30 s debounce per SKU and channel), in full every hour,
            and at once when a buffer changes. Paused channels and FBA / FBF listings are not
            pushed.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void push()}>
            {busy ? 'Pushing…' : channelId ? 'Push this channel now' : 'Push all now'}
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && <p className="notice">{notice}</p>}
      {missing && (
        <div className="sample-banner" role="note">
          <strong>Not available yet.</strong> Inventory sync is not running on this server.
        </div>
      )}

      <section className="card">
        <StatusTabs
          label="Inventory view"
          tabs={VIEWS}
          labels={VIEW_LABELS}
          active={view}
          counts={{}}
          onChange={(v) => update({ view: v === 'stock' ? '' : v })}
        />
        <div className="filters">
          {view === 'stock' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                update({ q: search.trim() });
              }}
            >
              <input
                type="search"
                aria-label="Search SKU"
                placeholder="Search SKU"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </form>
          )}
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

        {view === 'stock' && (
          <>
            {!rows && <p className="muted">Loading…</p>}
            {rows && rows.length === 0 && !missing && (
              <div className="empty">
                <strong>Nothing to sync yet</strong>
                Rows appear once a channel has mapped listings with sync on.
              </div>
            )}
            {rows && rows.length > 0 && (
              <div className="table-wrap">
                <table className="orders-table" aria-label="Inventory per SKU">
                  <thead>
                    <tr>
                      <th>Channel</th>
                      <th>SKU</th>
                      <th className="num">On hand</th>
                      <th className="num">Reserved</th>
                      <th className="num">Available</th>
                      <th className="num">Buffer</th>
                      <th className="num">Sellable to push</th>
                      <th className="num">Last pushed</th>
                      <th>Pending</th>
                      <th>Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.listingId}>
                        <td>{r.channelName}</td>
                        <td className="mono">{r.sku}</td>
                        <td className="num">{r.onHand}</td>
                        <td className="num">{r.reserved}</td>
                        <td className="num">{r.available}</td>
                        <td className="num">{r.buffer}</td>
                        <td className="num amount">{r.sellable}</td>
                        <td className="num" title={formatDateTime(r.lastPushedAt)}>
                          {r.lastPushedQty ?? '—'}
                          {r.lastPushedAt && <div className="cell-sub">{ago(r.lastPushedAt)}</div>}
                        </td>
                        <td>{r.pending ? <span className="spill amber">Pending</span> : '—'}</td>
                        <td className="error-text">{r.error ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {view === 'log' && (
          <>
            {!log && <p className="muted">Loading…</p>}
            {log && log.length === 0 && !missing && (
              <div className="empty">
                <strong>No pushes yet</strong>
                Every push is logged here with the quantity before and after.
              </div>
            )}
            {log && log.length > 0 && (
              <div className="table-wrap">
                <table className="orders-table" aria-label="Push log">
                  <thead>
                    <tr>
                      <th>At</th>
                      <th>Channel</th>
                      <th>SKU</th>
                      <th className="num">Before</th>
                      <th className="num">After</th>
                      <th>Status</th>
                      <th>Channel response</th>
                    </tr>
                  </thead>
                  <tbody>
                    {log.map((r, i) => (
                      <tr key={`${r.at}-${r.sku}-${i}`}>
                        <td>{formatDateTime(r.at)}</td>
                        <td>{r.channelName}</td>
                        <td className="mono">{r.sku}</td>
                        <td className="num">{r.before ?? '—'}</td>
                        <td className="num">{r.after ?? '—'}</td>
                        <td>
                          <span
                            className={`spill ${r.status === 'ok' || r.status === 'success' ? 'green' : r.status === 'failed' || r.status === 'error' ? 'red' : 'grey'}`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="cell-sub">{r.response ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {logCursor && (
              <div className="toolbar">
                <button type="button" onClick={() => void moreLog()}>
                  Load more
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
