import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { registerLocation } from './api';
import {
  LOCATION_TYPE_LABELS,
  LocationInput,
  PickupLocation,
  createPickupLocation,
  listPickupLocations,
  updatePickupLocation,
} from './pickupLocations';

const REG_LABELS: Record<string, string> = {
  registered: 'Registered',
  pending: 'Pending',
  failed: 'Failed',
  not_registered: 'Not registered',
};

/**
 * Pickup addresses per brand (ClickPost "Pickup addresses"; client answer 11 Dec 2026: each brand
 * gives its own registered warehouse addresses). Each card shows the address, pickup contact and
 * the location's registration with every courier account of the brand.
 */
export function PickupLocationsPage(): JSX.Element {
  const [locations, setLocations] = useState<PickupLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<PickupLocation | 'new' | null>(null);
  const [busyKey, setBusyKey] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLocations(await listPickupLocations());
      setErrors([]);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function register(location: PickupLocation, courierAccountId: string, label: string) {
    setBusyKey(`${location.id}:${courierAccountId}`);
    setMessage('');
    try {
      await registerLocation(courierAccountId, location.id, location.code);
      setMessage(`${location.name} registered with ${label}.`);
      await load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusyKey('');
    }
  }

  async function makeDefault(location: PickupLocation) {
    setBusyKey(`${location.id}:default`);
    try {
      await updatePickupLocation(location.id, { isDefault: true, version: location.version });
      setMessage(`${location.name} is now the default pickup location.`);
      await load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusyKey('');
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pickup locations</h1>
          <p>
            This brand&apos;s warehouses and stores that couriers pick up from. Register each one
            with every courier you ship with.
          </p>
        </div>
        <button type="button" className="primary" onClick={() => setEditing('new')}>
          Add pickup location
        </button>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {loading && !locations.length ? (
        <p className="muted">Loading pickup locations…</p>
      ) : !locations.length ? (
        <div className="card empty">
          <p>No pickup locations yet. Add the brand&apos;s first warehouse or store.</p>
        </div>
      ) : (
        <div className="pickup-cards">
          {locations.map((location) => (
            <article
              key={location.id}
              className={`pickup-card${location.isActive ? '' : ' inactive'}`}
              aria-label={location.name}
            >
              <div className="pickup-card-head">
                <div>
                  <h3>{location.name}</h3>
                  <span className="muted mono">{location.code}</span> ·{' '}
                  <span className="muted">
                    {LOCATION_TYPE_LABELS[location.type] ?? location.type}
                  </span>
                </div>
                <div>
                  {location.isDefault && <span className="badge default-badge">Default</span>}
                  {!location.isActive && <span className="badge">Inactive</span>}
                </div>
              </div>
              <address>
                {location.address.line1}
                {location.address.line2 ? `, ${location.address.line2}` : ''}
                <br />
                {location.address.city}, {location.address.state} {location.pincode}
              </address>
              <dl className="pickup-meta">
                <dt>Contact</dt>
                <dd>
                  {location.contactName || '—'}
                  {location.contactPhone ? ` · ${location.contactPhone}` : ''}
                </dd>
                <dt>Email</dt>
                <dd>{location.contactEmail || '—'}</dd>
                <dt>GSTIN</dt>
                <dd className="mono">{location.gstin || '—'}</dd>
              </dl>
              <div className="pickup-regs" aria-label="Courier registration">
                {location.registrations.length === 0 && (
                  <span className="muted">Add a courier account to register this location.</span>
                )}
                {location.registrations.map((reg) => (
                  <div key={reg.courierAccountId} className="pickup-reg">
                    <span>{reg.courierLabel}</span>
                    <span>
                      <span className={`badge reg-${reg.status}`}>
                        {REG_LABELS[reg.status] ?? reg.status}
                      </span>{' '}
                      {reg.status !== 'registered' && (
                        <button
                          type="button"
                          className="ghost small"
                          disabled={busyKey === `${location.id}:${reg.courierAccountId}`}
                          onClick={() =>
                            void register(location, reg.courierAccountId, reg.courierLabel)
                          }
                        >
                          Register
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <div className="toolbar">
                <button type="button" onClick={() => setEditing(location)}>
                  Edit
                </button>
                {!location.isDefault && location.isActive && (
                  <button
                    type="button"
                    disabled={busyKey === `${location.id}:default`}
                    onClick={() => void makeDefault(location)}
                  >
                    Make default
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {editing && (
        <LocationDialog
          location={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setMessage(`${saved.name} saved.`);
            void load();
          }}
        />
      )}
    </>
  );
}

function emptyForm(): LocationInput {
  return {
    code: '',
    name: '',
    type: 'warehouse',
    address: { line1: '', line2: '', city: '', state: '', pincode: '' },
    gstin: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    isDefault: false,
    isActive: true,
  };
}

function toForm(location: PickupLocation): LocationInput {
  return {
    code: location.code,
    name: location.name,
    type: location.type,
    address: {
      line1: location.address.line1,
      line2: location.address.line2 ?? '',
      city: location.address.city,
      state: location.address.state,
      pincode: location.pincode,
    },
    gstin: location.gstin ?? '',
    contactName: location.contactName ?? '',
    contactPhone: location.contactPhone ?? '',
    contactEmail: location.contactEmail ?? '',
    isDefault: location.isDefault,
    isActive: location.isActive,
  };
}

function LocationDialog({
  location,
  onClose,
  onSaved,
}: {
  location: PickupLocation | null;
  onClose: () => void;
  onSaved: (saved: PickupLocation) => void;
}) {
  const [form, setForm] = useState<LocationInput>(() =>
    location ? toForm(location) : emptyForm(),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const setAddress = (key: keyof LocationInput['address'], value: string) =>
    setForm({ ...form, address: { ...form.address, [key]: value } });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = location
        ? await updatePickupLocation(location.id, { ...form, version: location.version })
        : await createPickupLocation(form);
      onSaved(saved);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog card wide"
        role="dialog"
        aria-modal="true"
        aria-label={location ? `Edit ${location.name}` : 'Add pickup location'}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <h2>{location ? `Edit ${location.name}` : 'Add pickup location'}</h2>
        {errors.length > 0 && <ErrorList errors={errors} />}
        <div className="grid">
          <label>
            Name
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            Code
            <input
              required
              placeholder="WH-SUR-01"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </label>
          <label>
            Type
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as LocationInput['type'] })}
            >
              {Object.entries(LOCATION_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            GSTIN
            <input
              placeholder="24ABCDE1234F1Z5"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
            />
          </label>
          <label className="span-2">
            Address line 1
            <input
              required
              value={form.address.line1}
              onChange={(e) => setAddress('line1', e.target.value)}
            />
          </label>
          <label className="span-2">
            Address line 2
            <input
              value={form.address.line2}
              onChange={(e) => setAddress('line2', e.target.value)}
            />
          </label>
          <label>
            Pincode
            <input
              required
              inputMode="numeric"
              maxLength={6}
              value={form.address.pincode}
              onChange={(e) => setAddress('pincode', e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label>
            City
            <input
              required
              value={form.address.city}
              onChange={(e) => setAddress('city', e.target.value)}
            />
          </label>
          <label>
            State
            <input
              required
              value={form.address.state}
              onChange={(e) => setAddress('state', e.target.value)}
            />
          </label>
          <label>
            Contact name
            <input
              value={form.contactName}
              onChange={(e) => setForm({ ...form, contactName: e.target.value })}
            />
          </label>
          <label>
            Contact phone
            <input
              inputMode="tel"
              value={form.contactPhone}
              onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
            />
          </label>
          <label>
            Contact email
            <input
              type="email"
              value={form.contactEmail}
              onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
            />
          </label>
        </div>
        <fieldset className="check-group">
          <label className="check">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
            />
            Default pickup location
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            Active
          </label>
        </fieldset>
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
