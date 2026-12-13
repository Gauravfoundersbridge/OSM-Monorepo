import { useEffect, useState } from 'react';
import { loadAccounts, loadLocations } from '../couriers/data';
import { Location } from '../orders/types';
import { Dialog } from '../shipments/ui';
import { CourierMode } from './types';

/** Bulk "Allocate to location" (§5.1): every selected confirmed order ships from one location. */
export function BulkAllocateToLocationDialog({
  count,
  busy,
  onConfirm,
  onClose,
}: {
  count: number;
  busy?: boolean;
  onConfirm: (locationId: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [locations, setLocations] = useState<Location[] | null>(null);
  const [locationId, setLocationId] = useState('');

  useEffect(() => {
    loadLocations()
      .then((loaded) => setLocations(loaded.items))
      .catch(() => setLocations([]));
  }, []);

  return (
    <Dialog title={`Allocate ${count} order(s) to a location`} onClose={onClose}>
      <p className="muted">
        Stock is reserved at this location; the courier follows your rules. Orders the location
        cannot fully serve, or that are not confirmed, are skipped and listed.
      </p>
      <label>
        Ship-from location
        <select autoFocus value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">{locations ? 'Choose a location' : 'Loading…'}</option>
          {locations?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
              {l.city ? ` · ${l.city}` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!locationId || busy}
          onClick={() => onConfirm(locationId)}
        >
          {busy ? 'Allocating…' : 'Allocate orders'}
        </button>
      </div>
    </Dialog>
  );
}

/** Bulk "Assign courier": one courier account + mode for every selected allocated order. */
export function BulkAssignCourierDialog({
  count,
  busy,
  onConfirm,
  onClose,
}: {
  count: number;
  busy?: boolean;
  onConfirm: (courierAccountId: string, mode: CourierMode) => void;
  onClose: () => void;
}): JSX.Element {
  const [couriers, setCouriers] = useState<{ id: string; label: string; modes: string[] }[] | null>(
    null,
  );
  const [courierAccountId, setCourierAccountId] = useState('');
  const [mode, setMode] = useState<CourierMode>('surface');

  useEffect(() => {
    loadAccounts()
      .then((loaded) =>
        setCouriers(
          loaded.items
            .filter((a) => a.status === 'active')
            .map((a) => ({ id: a.id, label: a.label, modes: a.modes })),
        ),
      )
      .catch(() => setCouriers([]));
  }, []);

  const picked = couriers?.find((c) => c.id === courierAccountId);
  const modes: CourierMode[] = picked?.modes.includes('air')
    ? picked.modes.some((m) => m !== 'air')
      ? ['surface', 'air']
      : ['air']
    : ['surface'];

  return (
    <Dialog title={`Assign a courier to ${count} order(s)`} onClose={onClose}>
      <p className="muted">
        Applies to allocated or packed orders. Orders the courier cannot service are skipped and
        listed.
      </p>
      <label>
        Courier
        <select
          autoFocus
          value={courierAccountId}
          onChange={(e) => {
            setCourierAccountId(e.target.value);
            setMode('surface');
          }}
        >
          <option value="">{couriers ? 'Choose a courier' : 'Loading…'}</option>
          {couriers?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Mode
        <select
          aria-label="Mode"
          value={modes.includes(mode) ? mode : modes[0]}
          onChange={(e) => setMode(e.target.value as CourierMode)}
        >
          {modes.map((m) => (
            <option key={m} value={m}>
              {m === 'air' ? 'Air' : 'Surface'}
            </option>
          ))}
        </select>
      </label>
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!courierAccountId || busy}
          onClick={() => onConfirm(courierAccountId, modes.includes(mode) ? mode : modes[0])}
        >
          {busy ? 'Assigning…' : 'Assign courier'}
        </button>
      </div>
    </Dialog>
  );
}
