import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { CourierAccount } from '../couriers/types';
import { errorMessages } from '../orders/api';
import { Location } from '../orders/types';
import {
  addToManifest,
  closeManifest,
  createManifest,
  getManifest,
  listManifests,
  listShipments,
  openFile,
  removeFromManifest,
} from './api';
import { ShipmentsTable } from './ShipmentsTable';
import { ListPage, ManifestDetail, ManifestRow, ShipmentListItem } from './types';
import { usePickers } from './pickers';
import { dateTime, shortDate, todayIso } from './format';
import { Dialog } from './ui';

const TABS = [
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
  { key: 'picked_up', label: 'Picked up' },
  { key: 'all', label: 'All' },
];

const MANIFEST_TONE: Record<string, string> = {
  open: 'info',
  closed: 'warn',
  picked_up: 'good',
  partial: 'warn',
};

/** Manifests (§6.4 `/oms/shipments/manifests`): one open manifest per location, courier and day. */
export function ManifestsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'open';
  const navigate = useNavigate();
  const [data, setData] = useState<ListPage<ManifestRow> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    listManifests({ tab: tab === 'all' ? undefined : tab, limit: 100 })
      .then((page) => active && setData(page))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    return () => {
      active = false;
    };
  }, [tab]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Manifests</h1>
          <p>
            One open manifest per location, courier and pickup date. Closing it hands the list to
            the courier and marks shipments manifested.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/shipments/pickups">
            Pickups
          </Link>
          <button type="button" className="primary" onClick={() => setCreating(true)}>
            New manifest
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Manifest status">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? 'active' : undefined}
              onClick={() => setParams(t.key === 'open' ? {} : { tab: t.key }, { replace: true })}
            >
              {t.label}{' '}
              <span className="count">
                {data?.facets.tabs?.[t.key] ?? (tab === t.key ? (data?.total ?? '–') : '–')}
              </span>
            </button>
          ))}
        </div>
        {data && data.items.length === 0 ? (
          <div className="empty">
            <strong>No manifests here</strong>Create one, or add shipments from the shipments list
            (Add to manifest).
          </div>
        ) : (
          <div className="table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th>Manifest no</th>
                  <th>Courier</th>
                  <th>Location</th>
                  <th>Pickup date</th>
                  <th className="num">Shipments</th>
                  <th>Status</th>
                  <th>Closed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!data && (
                  <tr>
                    <td colSpan={8}>
                      <div className="skeleton" style={{ height: 18 }} />
                    </td>
                  </tr>
                )}
                {data?.items.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <Link className="mono" to={`/orders/shipments/manifests/${m.id}`}>
                        {m.manifestNo}
                      </Link>
                    </td>
                    <td>{m.courierLabel ?? '—'}</td>
                    <td>{m.locationName ?? '—'}</td>
                    <td>{shortDate(m.pickupDate)}</td>
                    <td className="num">{m.shipmentCount}</td>
                    <td>
                      <span className={`ship-chip ${MANIFEST_TONE[m.status] ?? 'neutral'}`}>
                        {m.status.replace('_', ' ')}
                      </span>
                      {m.overdue && <span className="flag bad">Not picked up</span>}
                    </td>
                    <td>
                      {dateTime(m.closedAt)}
                      {m.closedBy && <div className="cell-sub">{m.closedBy}</div>}
                    </td>
                    <td>
                      {m.documentFileId && (
                        <button
                          type="button"
                          className="ghost"
                          onClick={() =>
                            void openFile(m.documentFileId ?? '', `${m.manifestNo}.pdf`)
                          }
                        >
                          PDF
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {creating && (
        <CreateManifestDialog
          onClose={() => setCreating(false)}
          onCreated={(m) => navigate(`/orders/shipments/manifests/${m.id}`)}
        />
      )}
    </>
  );
}

function CreateManifestDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (m: ManifestRow) => void;
}) {
  const { accounts, locations } = usePickers();
  const [locationId, setLocationId] = useState('');
  const [courierAccountId, setCourierAccountId] = useState('');
  const [pickupDate, setPickupDate] = useState(todayIso());
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      onCreated(await createManifest({ locationId, courierAccountId, pickupDate }));
    } catch (e) {
      setErrors(errorMessages(e));
      setBusy(false);
    }
  }
  return (
    <Dialog title="New manifest" onClose={onClose}>
      <p className="muted">If an open manifest already exists for this combination, it opens.</p>
      <LocationCourierDate
        accounts={accounts}
        locations={locations}
        locationId={locationId}
        setLocationId={setLocationId}
        courierAccountId={courierAccountId}
        setCourierAccountId={setCourierAccountId}
        date={pickupDate}
        setDate={setPickupDate}
      />
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!locationId || !courierAccountId || !pickupDate || busy}
          onClick={() => void submit()}
        >
          Create manifest
        </button>
      </div>
    </Dialog>
  );
}

export function LocationCourierDate(props: {
  accounts: CourierAccount[];
  locations: Location[];
  locationId: string;
  setLocationId: (v: string) => void;
  courierAccountId: string;
  setCourierAccountId: (v: string) => void;
  date: string;
  setDate: (v: string) => void;
}): JSX.Element {
  return (
    <>
      <label>
        Location
        <select value={props.locationId} onChange={(e) => props.setLocationId(e.target.value)}>
          <option value="">Choose a location</option>
          {props.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Courier
        <select
          value={props.courierAccountId}
          onChange={(e) => props.setCourierAccountId(e.target.value)}
        >
          <option value="">Choose a courier</option>
          {props.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Pickup date
        <input type="date" value={props.date} onChange={(e) => props.setDate(e.target.value)} />
      </label>
    </>
  );
}

/** Manifest detail: shipments on it, add from label-ready shipments, close, PDF. */
export function ManifestDetailPage(): JSX.Element {
  const { manifestId = '' } = useParams();
  const [m, setM] = useState<ManifestDetail | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let active = true;
    getManifest(manifestId)
      .then((v) => active && setM(v))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    return () => {
      active = false;
    };
  }, [manifestId, reloadKey]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErrors([]);
    try {
      await fn();
      setReloadKey((k) => k + 1);
    } catch (e) {
      setErrors(errorMessages(e));
    } finally {
      setBusy(false);
    }
  }

  const open = m?.status === 'open';
  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Manifest</span>
          <h1>{m?.manifestNo ?? 'Manifest'}</h1>
          {m && (
            <p>
              {m.courierLabel} · {m.locationName} · pickup {shortDate(m.pickupDate)} ·{' '}
              <span className={`ship-chip ${MANIFEST_TONE[m.status] ?? 'neutral'}`}>
                {m.status.replace('_', ' ')}
              </span>
              {m.overdue && <span className="flag bad">Closed but not picked up</span>}
            </p>
          )}
        </div>
        <div className="actions">
          <Link className="button" to="/orders/shipments/manifests">
            Back to manifests
          </Link>
          {m?.documentFileId && (
            <button
              type="button"
              onClick={() => void openFile(m.documentFileId ?? '', `${m.manifestNo}.pdf`)}
            >
              Download PDF
            </button>
          )}
          {open && (
            <>
              <button type="button" disabled={busy} onClick={() => setAdding(true)}>
                Add shipments
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !m?.shipments.length}
                onClick={() => void run(() => closeManifest(manifestId))}
              >
                Close manifest
              </button>
            </>
          )}
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {m && (
        <section className="card">
          <div className="card-head">
            <h2>{m.shipments.length} shipments</h2>
          </div>
          {m.shipments.length === 0 ? (
            <div className="empty">
              <strong>No shipments on this manifest</strong>Add shipments whose label is generated.
            </div>
          ) : (
            <ShipmentsTable
              items={m.shipments}
              compact
              extra={
                open
                  ? (s) => (
                      <button
                        type="button"
                        className="ghost danger"
                        disabled={busy}
                        onClick={() => void run(() => removeFromManifest(manifestId, s.id))}
                      >
                        Remove
                      </button>
                    )
                  : undefined
              }
            />
          )}
        </section>
      )}
      {adding && m && (
        <AddShipmentsDialog
          manifest={m}
          onClose={() => setAdding(false)}
          onAdd={(ids) =>
            void run(async () => {
              await addToManifest(manifestId, ids);
              setAdding(false);
            })
          }
        />
      )}
    </>
  );
}

function AddShipmentsDialog({
  manifest,
  onClose,
  onAdd,
}: {
  manifest: ManifestDetail;
  onClose: () => void;
  onAdd: (ids: string[]) => void;
}) {
  const [items, setItems] = useState<ShipmentListItem[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    listShipments({
      tab: 'pickup_pending',
      courierAccountId: manifest.courierAccountId,
      locationId: manifest.locationId,
      limit: 200,
    })
      .then((p) => setItems(p.items.filter((s) => !s.manifestId)))
      .catch(() => setItems([]));
  }, [manifest.courierAccountId, manifest.locationId]);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Dialog title="Add shipments to manifest" onClose={onClose} wide>
      <p className="muted">
        Label-generated shipments for {manifest.courierLabel} from {manifest.locationName}.
      </p>
      {items === null ? (
        <p className="faint">Loading…</p>
      ) : items.length === 0 ? (
        <p className="faint">No label-ready shipments for this courier and location.</p>
      ) : (
        <ShipmentsTable
          items={items}
          compact
          selected={selected}
          onToggle={toggle}
          onToggleAll={() =>
            setSelected(
              items.every((s) => selected.has(s.id)) ? new Set() : new Set(items.map((s) => s.id)),
            )
          }
        />
      )}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!selected.size}
          onClick={() => onAdd([...selected])}
        >
          Add {selected.size || ''} shipments
        </button>
      </div>
    </Dialog>
  );
}
