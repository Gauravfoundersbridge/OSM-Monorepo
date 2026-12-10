import { useEffect, useMemo } from 'react';
import { useWarehousesQuery } from '../api/warehouseApi';

/**
 * Location switcher (task.md §10). Lists active warehouses the acting user is scoped to; the
 * choice is remembered in localStorage and drives every location-scoped screen.
 */
export function LocationSwitcher({
  locationIds,
  value,
  onChange,
}: {
  locationIds: string[] | null | undefined;
  value: string;
  onChange: (id: string) => void;
}): JSX.Element {
  const { data, isLoading, error } = useWarehousesQuery({ page_size: 200, sort: 'code:asc' });
  const options = useMemo(
    () =>
      (data?.data ?? []).filter(
        (w) => w.kind === 'warehouse' && (locationIds == null || locationIds.includes(w.id)),
      ),
    [data, locationIds],
  );

  // Fall back to the default ship-from (or the first warehouse) when nothing valid is selected.
  useEffect(() => {
    if (!options.length || options.some((w) => w.id === value)) return;
    const fallback =
      options.find((w) => w.isDefaultShipFrom && w.status === 'active') ?? options[0];
    onChange(fallback.id);
  }, [options, value, onChange]);

  return (
    <label className="wms-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      Location
      <select
        aria-label="Location"
        value={value}
        disabled={isLoading || Boolean(error) || options.length === 0}
        onChange={(e) => onChange(e.target.value)}
        title={error ? 'Could not load warehouses' : undefined}
      >
        {options.length === 0 && (
          <option value="">
            {isLoading ? 'Loading…' : error ? 'Unavailable' : 'No warehouses'}
          </option>
        )}
        {options.map((w) => (
          <option key={w.id} value={w.id}>
            {w.code} · {w.name}
            {w.status === 'closed' ? ' (closed)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
