import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { cancelPickup, listPickups, schedulePickup } from './api';
import { LocationCourierDate } from './ManifestsPage';
import { usePickers } from './pickers';
import { ListPage, PickupRow } from './types';
import { dateTime, shortDate, todayIso } from './format';
import { Dialog } from './ui';

const TABS = [
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed' },
  { key: 'missed', label: 'Missed' },
  { key: 'all', label: 'All' },
];

const TONE: Record<string, string> = {
  requested: 'info',
  scheduled: 'info',
  completed: 'good',
  partial: 'warn',
  missed: 'bad',
  failed: 'bad',
  cancelled: 'neutral',
};

const SLOTS = ['10:00-13:00', '13:00-16:00', '16:00-19:00'];

/** Pickups (§6.4 `/oms/shipments/pickups`): per location per courier per day. */
export function PickupsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'today';
  const [data, setData] = useState<ListPage<PickupRow> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [scheduling, setScheduling] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    listPickups({ tab: tab === 'all' ? undefined : tab, limit: 100 })
      .then((p) => active && setData(p))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    return () => {
      active = false;
    };
  }, [tab, reloadKey]);

  async function cancel(id: string) {
    try {
      await cancelPickup(id);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setErrors(errorMessages(e));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pickups</h1>
          <p>Courier pickups per location and day, with the courier&apos;s confirmation number.</p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/shipments/manifests">
            Manifests
          </Link>
          <button type="button" className="primary" onClick={() => setScheduling(true)}>
            Schedule pickup
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Pickup status">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? 'active' : undefined}
              onClick={() => setParams(t.key === 'today' ? {} : { tab: t.key }, { replace: true })}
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
            <strong>No pickups here</strong>Schedule a pickup for a location and courier.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th>Pickup date</th>
                  <th>Slot</th>
                  <th>Courier</th>
                  <th>Location</th>
                  <th className="num">Expected</th>
                  <th className="num">Picked</th>
                  <th>Courier pickup id</th>
                  <th>Status</th>
                  <th>Requested</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!data && (
                  <tr>
                    <td colSpan={10}>
                      <div className="skeleton" style={{ height: 18 }} />
                    </td>
                  </tr>
                )}
                {data?.items.map((p) => (
                  <tr key={p.id}>
                    <td>{shortDate(p.pickupDate)}</td>
                    <td>{p.slot ?? '—'}</td>
                    <td>{p.courierLabel ?? '—'}</td>
                    <td>{p.locationName ?? '—'}</td>
                    <td className="num">{p.expectedCount}</td>
                    <td className="num">{p.pickedCount}</td>
                    <td className="mono">{p.courierPickupId ?? '—'}</td>
                    <td>
                      <span className={`ship-chip ${TONE[p.status] ?? 'neutral'}`}>{p.status}</span>
                      {p.failureReason && <div className="cell-sub">{p.failureReason}</div>}
                    </td>
                    <td>{dateTime(p.requestedAt)}</td>
                    <td>
                      {(p.status === 'requested' || p.status === 'scheduled') && (
                        <button
                          type="button"
                          className="ghost danger"
                          onClick={() => void cancel(p.id)}
                        >
                          Cancel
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
      {scheduling && (
        <ScheduleDialog
          onClose={() => setScheduling(false)}
          onDone={() => {
            setScheduling(false);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </>
  );
}

function ScheduleDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { accounts, locations } = usePickers();
  const [locationId, setLocationId] = useState('');
  const [courierAccountId, setCourierAccountId] = useState('');
  const [date, setDate] = useState(todayIso());
  const [slot, setSlot] = useState(SLOTS[1]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await schedulePickup({ locationId, courierAccountId, pickupDate: date, slot });
      onDone();
    } catch (e) {
      setErrors(errorMessages(e));
      setBusy(false);
    }
  }
  return (
    <Dialog title="Schedule pickup" onClose={onClose}>
      <LocationCourierDate
        accounts={accounts}
        locations={locations}
        locationId={locationId}
        setLocationId={setLocationId}
        courierAccountId={courierAccountId}
        setCourierAccountId={setCourierAccountId}
        date={date}
        setDate={setDate}
      />
      <label>
        Slot
        <select value={slot} onChange={(e) => setSlot(e.target.value)}>
          {SLOTS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!locationId || !courierAccountId || busy}
          onClick={() => void submit()}
        >
          Request pickup
        </button>
      </div>
    </Dialog>
  );
}
