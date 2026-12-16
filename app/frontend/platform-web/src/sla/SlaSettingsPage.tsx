import { useEffect, useState } from 'react';
import { orSample } from '../allocation/sampleAllocation';
import { ErrorList } from '../components/ErrorList';
import { loadAccounts, loadLocations } from '../couriers/data';
import { errorMessages, isConflict } from '../orders/api';
import { Location } from '../orders/types';
import {
  getLocationCalendar,
  getLocationCutoffs,
  getOrderSettings,
  listSlaDefinitions,
  patchOrderSettings,
  saveLocationCalendar,
  saveLocationCutoffs,
  saveSlaDefinitions,
} from './api';
import {
  sampleCalendar,
  sampleCutoffs,
  sampleDefinitions,
  sampleSaveCalendar,
  sampleSaveCutoffs,
  sampleSaveDefinitions,
  sampleSaveSettings,
  sampleSettings,
} from './sampleSla';
import {
  LocationCalendar,
  LocationCutoff,
  SLA_KINDS,
  SLA_KIND_LABELS,
  SlaDefinition,
  SlaKind,
  SlaSettings,
  WEEKDAYS,
} from './types';

const CHANNELS = ['shopify', 'amazon', 'flipkart', 'myntra', 'nykaa', 'manual', 'csv', 'api'];
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function useSaved() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);
  return [message, setMessage] as const;
}

/** Order settings → SLA (§8.8): defaults, definitions by channel / location, calendars, cut-offs. */
export function SlaSettingsPage(): JSX.Element {
  const [locations, setLocations] = useState<Location[]>([]);
  const [couriers, setCouriers] = useState<{ id: string; label: string }[]>([]);
  const [locationId, setLocationId] = useState('');

  useEffect(() => {
    loadLocations()
      .then((loaded) => {
        setLocations(loaded.items);
        setLocationId((current) => current || loaded.items[0]?.id || '');
      })
      .catch(() => undefined);
    loadAccounts()
      .then((loaded) => setCouriers(loaded.items.map((a) => ({ id: a.id, label: a.label }))))
      .catch(() => undefined);
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Order settings</span>
          <h1>SLA</h1>
          <p>
            How long each step may take, which hours count, and when each location hands over to
            couriers. The most specific definition wins: channel + location, then channel, then
            location, then the defaults.
          </p>
        </div>
      </div>
      <SlaDefaults />
      <DefinitionsEditor locations={locations} />
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Location calendar and pickup cut-offs</h2>
            <span className="card-sub">
              Business hours and holidays drive business-hours SLAs; cut-offs set the ship-by time.
            </span>
          </div>
          <select
            aria-label="Location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        {locationId ? (
          <div className="sla-location" key={locationId}>
            <CalendarEditor locationId={locationId} />
            <CutoffsEditor locationId={locationId} couriers={couriers} />
          </div>
        ) : (
          <p className="muted">No locations yet.</p>
        )}
      </section>
    </>
  );
}

function SlaDefaults() {
  const [form, setForm] = useState<SlaSettings | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useSaved();

  useEffect(() => {
    orSample(getOrderSettings, sampleSettings)
      .then(({ value, sample: s }) => {
        setForm(value.sla);
        setVersion(value.version);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, []);

  async function save() {
    if (!form) return;
    setErrors([]);
    const changes = {
      confirmWithinHours: form.confirmWithinHours,
      shipWithinHours: form.shipWithinHours,
      ndrResponseHours: form.ndrResponseHours,
    };
    try {
      const saved = sample
        ? sampleSaveSettings('sla', changes)
        : await patchOrderSettings('sla', version, changes);
      setForm(saved.sla);
      setVersion(saved.version);
      setMessage('Defaults saved.');
    } catch (error) {
      setErrors(
        isConflict(error)
          ? ['Someone else changed these settings. Reload the page and try again.']
          : errorMessages(error),
      );
    }
  }

  const field = (
    key: 'confirmWithinHours' | 'shipWithinHours' | 'ndrResponseHours',
    label: string,
  ) =>
    form && (
      <label>
        {label}
        <input
          type="number"
          min={1}
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
        />
      </label>
    );

  return (
    <section className="card">
      <div className="card-head">
        <h2>Defaults</h2>
        {sample && <span className="faint">Sample data</span>}
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {form && (
        <>
          <div className="grid">
            {field('confirmWithinHours', 'Confirm within (hours)')}
            {field('shipWithinHours', 'Ship within (hours)')}
            {field('ndrResponseHours', 'NDR response within (hours)')}
          </div>
          <div className="toolbar">
            <span />
            <button type="button" className="primary" onClick={() => void save()}>
              Save defaults
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function DefinitionsEditor({ locations }: { locations: Location[] }) {
  const [rows, setRows] = useState<SlaDefinition[] | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useSaved();

  useEffect(() => {
    orSample(listSlaDefinitions, sampleDefinitions, (v) => v.length === 0)
      .then(({ value, sample: s }) => {
        setRows(value);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, []);

  const setRow = (i: number, changes: Partial<SlaDefinition>) =>
    setRows((current) => current?.map((r, j) => (j === i ? { ...r, ...changes } : r)) ?? null);

  async function save() {
    if (!rows) return;
    setErrors([]);
    const clean = rows.map((r) => ({
      kind: r.kind,
      hours: r.hours,
      businessHoursOnly: r.businessHoursOnly,
      channel: r.channel || null,
      locationId: r.locationId || null,
    }));
    const keys = clean.map((r) => `${r.kind}|${r.channel}|${r.locationId}`);
    if (new Set(keys).size !== keys.length) {
      setErrors(['Two rows have the same step, channel and location. Remove one.']);
      return;
    }
    if (clean.some((r) => !(r.hours > 0))) {
      setErrors(['Hours must be more than 0.']);
      return;
    }
    try {
      setRows(sample ? sampleSaveDefinitions(clean) : await saveSlaDefinitions(clean));
      setMessage('SLA definitions saved.');
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>SLA definitions</h2>
          <span className="card-sub">Leave channel or location as Any to apply broadly.</span>
        </div>
        {sample && <span className="faint">Sample data</span>}
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {rows && (
        <div className="table-wrap">
          <table aria-label="SLA definitions">
            <thead>
              <tr>
                <th>Step</th>
                <th>Channel</th>
                <th>Location</th>
                <th className="num">Hours</th>
                <th>Business hours only</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>
                    <select
                      aria-label={`Step for row ${i + 1}`}
                      value={r.kind}
                      onChange={(e) => setRow(i, { kind: e.target.value as SlaKind })}
                    >
                      {SLA_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {SLA_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`Channel for row ${i + 1}`}
                      value={r.channel ?? ''}
                      onChange={(e) => setRow(i, { channel: e.target.value || null })}
                    >
                      <option value="">Any</option>
                      {CHANNELS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`Location for row ${i + 1}`}
                      value={r.locationId ?? ''}
                      onChange={(e) => setRow(i, { locationId: e.target.value || null })}
                    >
                      <option value="">Any</option>
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      type="number"
                      min={1}
                      className="qty-input"
                      aria-label={`Hours for row ${i + 1}`}
                      value={r.hours}
                      onChange={(e) => setRow(i, { hours: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Business hours only for row ${i + 1}`}
                      checked={r.businessHoursOnly}
                      onChange={(e) => setRow(i, { businessHoursOnly: e.target.checked })}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Remove row ${i + 1}`}
                      onClick={() => setRows(rows.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="toolbar">
        <button
          type="button"
          onClick={() =>
            setRows([...(rows ?? []), { kind: 'ship', hours: 24, businessHoursOnly: true }])
          }
        >
          + Add definition
        </button>
        <button type="button" className="primary" disabled={!rows} onClick={() => void save()}>
          Save definitions
        </button>
      </div>
    </section>
  );
}

function CalendarEditor({ locationId }: { locationId: string }) {
  const [cal, setCal] = useState<LocationCalendar | null>(null);
  const [sample, setSample] = useState(false);
  const [holiday, setHoliday] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useSaved();

  useEffect(() => {
    orSample(
      () => getLocationCalendar(locationId),
      () => sampleCalendar(locationId),
    )
      .then(({ value, sample: s }) => {
        setCal(value);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [locationId]);

  async function save() {
    if (!cal) return;
    setErrors([]);
    try {
      setCal(
        sample ? sampleSaveCalendar(locationId, cal) : await saveLocationCalendar(locationId, cal),
      );
      setMessage('Calendar saved.');
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  if (!cal)
    return errors.length ? <ErrorList errors={errors} /> : <p className="muted">Loading…</p>;
  return (
    <div className="sla-calendar">
      <h3>Business hours</h3>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <div className="grid">
        <label>
          Timezone
          <input
            value={cal.timezone}
            onChange={(e) => setCal({ ...cal, timezone: e.target.value })}
          />
        </label>
        <label>
          Allocation priority (lower first)
          <input
            type="number"
            value={cal.priority}
            onChange={(e) => setCal({ ...cal, priority: Number(e.target.value) })}
          />
        </label>
      </div>
      <table aria-label="Business hours">
        <tbody>
          {WEEKDAYS.map((day, i) => {
            const hours = cal.businessHours[day];
            return (
              <tr key={day}>
                <td>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!hours}
                      onChange={(e) =>
                        setCal({
                          ...cal,
                          businessHours: {
                            ...cal.businessHours,
                            [day]: e.target.checked ? ['09:00', '18:00'] : null,
                          },
                        })
                      }
                    />
                    {DAY_LABELS[i]}
                  </label>
                </td>
                <td>
                  {hours ? (
                    <span className="inline-form">
                      <input
                        type="time"
                        aria-label={`${DAY_LABELS[i]} opens`}
                        value={hours[0]}
                        onChange={(e) =>
                          setCal({
                            ...cal,
                            businessHours: {
                              ...cal.businessHours,
                              [day]: [e.target.value, hours[1]],
                            },
                          })
                        }
                      />
                      –
                      <input
                        type="time"
                        aria-label={`${DAY_LABELS[i]} closes`}
                        value={hours[1]}
                        onChange={(e) =>
                          setCal({
                            ...cal,
                            businessHours: {
                              ...cal.businessHours,
                              [day]: [hours[0], e.target.value],
                            },
                          })
                        }
                      />
                    </span>
                  ) : (
                    <span className="faint">Closed</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h3>Holidays</h3>
      <div className="flags">
        {cal.holidays.length === 0 && <span className="faint">None</span>}
        {[...cal.holidays].sort().map((h) => (
          <span key={h} className="tag-chip">
            {h}
            <button
              type="button"
              className="ghost"
              aria-label={`Remove holiday ${h}`}
              onClick={() => setCal({ ...cal, holidays: cal.holidays.filter((x) => x !== h) })}
            >
              ×
            </button>
          </span>
        ))}
        <input
          type="date"
          aria-label="Holiday date"
          value={holiday}
          onChange={(e) => setHoliday(e.target.value)}
        />
        <button
          type="button"
          className="ghost small"
          disabled={!holiday || cal.holidays.includes(holiday)}
          onClick={() => {
            setCal({ ...cal, holidays: [...cal.holidays, holiday] });
            setHoliday('');
          }}
        >
          Add holiday
        </button>
      </div>
      <div className="toolbar">
        <span />
        <button type="button" className="primary" onClick={() => void save()}>
          Save calendar
        </button>
      </div>
    </div>
  );
}

function CutoffsEditor({
  locationId,
  couriers,
}: {
  locationId: string;
  couriers: { id: string; label: string }[];
}) {
  const [rows, setRows] = useState<LocationCutoff[] | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useSaved();

  useEffect(() => {
    orSample(
      () => getLocationCutoffs(locationId),
      () => sampleCutoffs(locationId),
    )
      .then(({ value, sample: s }) => {
        setRows(value);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [locationId]);

  const setRow = (i: number, changes: Partial<LocationCutoff>) =>
    setRows((current) => current?.map((r, j) => (j === i ? { ...r, ...changes } : r)) ?? null);

  async function save() {
    if (!rows) return;
    setErrors([]);
    if (rows.some((r) => !/^\d{2}:\d{2}$/.test(r.cutoffTime) || r.days.length === 0)) {
      setErrors(['Every cut-off needs a time and at least one day.']);
      return;
    }
    const clean = rows.map((r) => ({ ...r, courierAccountId: r.courierAccountId || null }));
    try {
      setRows(
        sample
          ? sampleSaveCutoffs(locationId, clean)
          : await saveLocationCutoffs(locationId, clean),
      );
      setMessage('Cut-offs saved.');
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <div className="sla-cutoffs">
      <h3>Pickup cut-offs</h3>
      <p className="faint">Orders allocated after the cut-off ship the next working day.</p>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {rows && (
        <table aria-label="Pickup cut-offs">
          <thead>
            <tr>
              <th>Courier</th>
              <th>Cut-off</th>
              <th>Days</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <select
                    aria-label={`Courier for cut-off ${i + 1}`}
                    value={r.courierAccountId ?? ''}
                    onChange={(e) => setRow(i, { courierAccountId: e.target.value || null })}
                  >
                    <option value="">Any courier</option>
                    {couriers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="time"
                    aria-label={`Cut-off time ${i + 1}`}
                    value={r.cutoffTime}
                    onChange={(e) => setRow(i, { cutoffTime: e.target.value })}
                  />
                </td>
                <td>
                  <span className="check-row">
                    {DAY_LABELS.map((label, d) => (
                      <label key={label} className="check">
                        <input
                          type="checkbox"
                          checked={r.days.includes(d + 1)}
                          onChange={() =>
                            setRow(i, {
                              days: r.days.includes(d + 1)
                                ? r.days.filter((x) => x !== d + 1)
                                : [...r.days, d + 1].sort(),
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    className="ghost small"
                    aria-label={`Remove cut-off ${i + 1}`}
                    onClick={() => setRows(rows.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="toolbar">
        <button
          type="button"
          onClick={() =>
            setRows([
              ...(rows ?? []),
              { courierAccountId: null, cutoffTime: '16:00', days: [1, 2, 3, 4, 5, 6] },
            ])
          }
        >
          + Add cut-off
        </button>
        <button type="button" className="primary" disabled={!rows} onClick={() => void save()}>
          Save cut-offs
        </button>
      </div>
    </div>
  );
}
