import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useBinsQuery, useSkusQuery } from '../../api/warehouseApi';
import type { StockState } from '../../api/types';
import { SearchInput, Select, StatusBadge, humanise } from '../../components';
import { INVENTORY_TABS } from './inventory-utils';

type Tone = 'green' | 'amber' | 'red' | 'blue' | 'grey';

export function InventoryNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Inventory">
      {INVENTORY_TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/inventory/${t.to}`}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

const STATE_TONES: Record<StockState, Tone> = {
  received: 'blue',
  qc_hold: 'amber',
  available: 'green',
  reserved: 'blue',
  picked: 'blue',
  packed: 'blue',
  dispatched: 'grey',
  returned: 'amber',
  damaged: 'red',
  scrapped: 'grey',
};

export function StateBadge({ state }: { state: StockState }): JSX.Element {
  return <StatusBadge status={state} tone={STATE_TONES[state] ?? 'grey'} />;
}

const STATUS_TONES: Record<string, Tone> = {
  active: 'green',
  open: 'blue',
  in_progress: 'blue',
  draft: 'grey',
  pending_approval: 'amber',
  approved: 'blue',
  posted: 'green',
  done: 'green',
  rejected: 'red',
  cancelled: 'grey',
  released: 'grey',
  expired: 'red',
  recalled: 'red',
  blocked: 'amber',
  picked: 'blue',
  consumed: 'grey',
  full: 'amber',
};

export function DocStatus({ status }: { status: string }): JSX.Element {
  return <StatusBadge status={status} tone={STATUS_TONES[status] ?? 'grey'} />;
}

/** Search-then-pick SKU field for operation forms. */
export function SkuPicker({
  label = 'SKU',
  value,
  onChange,
}: {
  label?: string;
  value: string;
  /** Called with the SKU id and its code. */
  onChange: (id: string, code?: string) => void;
}): JSX.Element {
  const [q, setQ] = useState('');
  const { data } = useSkusQuery({ q: q || undefined, page_size: 20, status: 'active' });
  return (
    <div className="wms-picker">
      <SearchInput value={q} onSearch={setQ} placeholder="Search SKU code or name" />
      <Select
        label={label}
        value={value}
        placeholder="Choose a SKU"
        options={(data?.data ?? []).map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
        onChange={(e) =>
          onChange(e.target.value, data?.data.find((s) => s.id === e.target.value)?.code)
        }
      />
    </div>
  );
}

/** Search-then-pick bin field scoped to one location. */
export function BinPicker({
  locationId,
  label = 'Bin',
  value,
  onChange,
  pickableOnly,
}: {
  locationId: string;
  label?: string;
  value: string;
  /** Called with the bin id and its code. */
  onChange: (id: string, code?: string) => void;
  pickableOnly?: boolean;
}): JSX.Element {
  const [q, setQ] = useState('');
  const { data } = useBinsQuery({
    location_id: locationId,
    q: q || undefined,
    page_size: 50,
    pickable: pickableOnly ? 'true' : undefined,
  });
  return (
    <div className="wms-picker">
      <SearchInput value={q} onSearch={setQ} placeholder="Search bin code" />
      <Select
        label={label}
        value={value}
        placeholder="Choose a bin"
        options={(data?.data ?? []).map((b) => ({
          value: b.id,
          label: `${b.code} (${humanise(b.zoneKind)}${b.status !== 'active' ? `, ${b.status}` : ''})`,
        }))}
        onChange={(e) =>
          onChange(e.target.value, data?.data.find((b) => b.id === e.target.value)?.code)
        }
      />
    </div>
  );
}
