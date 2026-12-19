import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { CountFrequency, CountPlan, CountPlanInput } from '../../api/types';
import { COUNT_FREQUENCIES } from '../../api/types';
import {
  useCountPlansQuery,
  useCreateCountPlanMutation,
  useZonesQuery,
} from '../../api/warehouseApi';
import {
  Checkbox,
  Column,
  DataTable,
  Drawer,
  ErrorState,
  FilterBar,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { BinPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { formatDate, formatPct } from '../p9-utils';
import { RequireLocation } from '../RequireLocation';
import { scheduleText, scopeText, WEEKDAYS } from './counts-utils';
import { CountsNav } from './CountsKit';

type View = 'active' | 'paused' | 'archived' | 'all';
const VIEWS: { value: View; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
];

/** Count plans (spec §7.7): which bins to cycle-count, how often, blind or not, tolerance. */
export function CountPlansPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canManage = usePermission('wms.counts.manage');
  const view = (list.get('view') || 'active') as View;
  const [creating, setCreating] = useState(false);
  const { data, isFetching, error, refetch } = useCountPlansQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: view === 'all' ? undefined : view,
  });

  const columns: Column<CountPlan>[] = [
    {
      key: 'plan_no',
      header: 'Plan',
      render: (p) => (
        <>
          <Link to={`/warehouse/counts/plans/${p.id}`}>{p.name}</Link>
          <div className="wms-muted">
            {p.planNo} · {p.locationCode}
          </div>
        </>
      ),
    },
    { key: 'scope', header: 'Scope', render: (p) => scopeText(p.scope) },
    {
      key: 'schedule',
      header: 'Schedule',
      render: (p) => (
        <>
          {scheduleText(p.schedule)}
          <div className="wms-muted">Next run {formatDate(p.nextRunOn)}</div>
        </>
      ),
    },
    {
      key: 'mode',
      header: 'Mode',
      render: (p) => (
        <>
          {p.blind ? 'Blind' : 'Informed'}
          <div className="wms-muted">Tolerance {formatPct(p.tolerancePct)}</div>
        </>
      ),
    },
    { key: 'open', header: 'Open tasks', numeric: true, render: (p) => formatQty(p.openTasks) },
    {
      key: 'last',
      header: 'Last generated',
      render: (p) => formatDateTime(p.lastGeneratedAt),
    },
    { key: 'status', header: 'Status', render: (p) => <P9Status status={p.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Count plans"
        subtitle="Cycle-count plans: which bins, how often, blind or informed, and the variance tolerance."
        crumbs={[{ label: 'Counts' }, { label: 'Count plans' }]}
        actions={
          canManage && (
            <button type="button" className="wms-btn primary" onClick={() => setCreating(true)}>
              New plan
            </button>
          )
        }
      />
      <CountsNav />
      <Tabs label="Plan status" tabs={VIEWS} value={view} onChange={(v) => list.set({ view: v })} />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Plan name"
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(p) => p.id}
            loading={isFetching && !data}
            emptyTitle="No count plans"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {creating && (
        <Drawer open title="New count plan" onClose={() => setCreating(false)}>
          <RequireLocation>
            {(loc) => <PlanForm locationId={loc} onDone={() => setCreating(false)} />}
          </RequireLocation>
        </Drawer>
      )}
    </>
  );
}

function PlanForm({ locationId, onDone }: { locationId: string; onDone: () => void }): JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const zones = useZonesQuery(locationId);
  const [create, { isLoading }] = useCreateCountPlanMutation();
  const [name, setName] = useState('');
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [binIds, setBinIds] = useState<string[]>([]);
  const [binPick, setBinPick] = useState('');
  const [onlyWithStock, setOnlyWithStock] = useState(true);
  const [notCounted, setNotCounted] = useState('');
  const [frequency, setFrequency] = useState<CountFrequency>('weekly');
  const [dayOfWeek, setDayOfWeek] = useState('1');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [blind, setBlind] = useState(true);
  const [tolerance, setTolerance] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [binCodes, setBinCodes] = useState<Record<string, string>>({});
  const binCode = (id: string): string => binCodes[id] ?? id.slice(0, 8);

  const toggleZone = (id: string): void =>
    setZoneIds((z) => (z.includes(id) ? z.filter((x) => x !== id) : [...z, id]));

  const submit = async (): Promise<void> => {
    const body: CountPlanInput = {
      locationId,
      name: name.trim(),
      scope: {
        ...(zoneIds.length ? { zoneIds } : {}),
        ...(binIds.length ? { binIds } : {}),
        onlyWithStock,
        ...(notCounted ? { notCountedForDays: Number(notCounted) } : {}),
      },
      schedule: {
        frequency,
        ...(frequency === 'weekly' ? { dayOfWeek: Number(dayOfWeek) } : {}),
        ...(frequency === 'monthly' ? { dayOfMonth: Number(dayOfMonth) } : {}),
      },
      blind,
      ...(tolerance ? { tolerancePct: Number(tolerance) } : {}),
    };
    const result = await create(body);
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      toast(`Plan ${result.data.planNo} created`, 'success');
      onDone();
      navigate(`/warehouse/counts/plans/${result.data.id}`);
    }
  };

  return (
    <form
      aria-label="Count plan"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {failure && <ActionError message={failure} />}
      <TextInput
        label="Name"
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
      />
      <fieldset className="wms-field">
        <legend>Zones (none = whole warehouse)</legend>
        {(zones.data ?? []).map((z) => (
          <Checkbox
            key={z.id}
            label={`${z.code} — ${z.name}`}
            checked={zoneIds.includes(z.id)}
            onChange={() => toggleZone(z.id)}
          />
        ))}
      </fieldset>
      <BinPicker
        locationId={locationId}
        label="Add a bin (optional)"
        value={binPick}
        onChange={(id, code) => {
          setBinPick('');
          if (!id || binIds.includes(id)) return;
          setBinIds((b) => [...b, id]);
          if (code) setBinCodes((c) => ({ ...c, [id]: code }));
        }}
      />
      {binIds.length > 0 && (
        <ul className="wms-trail" aria-label="Chosen bins">
          {binIds.map((id) => (
            <li key={id}>
              {binCode(id)}{' '}
              <button
                type="button"
                className="wms-link"
                onClick={() => setBinIds((b) => b.filter((x) => x !== id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <Checkbox
        label="Only bins holding stock"
        checked={onlyWithStock}
        onChange={(e) => setOnlyWithStock(e.target.checked)}
      />
      <NumberInput
        label="Skip bins counted within (days, optional)"
        min={1}
        value={notCounted}
        onChange={(e) => setNotCounted(e.target.value)}
      />
      <Select
        label="Frequency"
        value={frequency}
        options={COUNT_FREQUENCIES.map((f) => ({ value: f, label: humanise(f) }))}
        onChange={(e) => setFrequency(e.target.value as CountFrequency)}
      />
      {frequency === 'weekly' && (
        <Select
          label="Day of week"
          value={dayOfWeek}
          options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))}
          onChange={(e) => setDayOfWeek(e.target.value)}
        />
      )}
      {frequency === 'monthly' && (
        <NumberInput
          label="Day of month (1–28)"
          min={1}
          max={28}
          value={dayOfMonth}
          onChange={(e) => setDayOfMonth(e.target.value)}
        />
      )}
      <Checkbox
        label="Blind count (counters do not see expected quantities)"
        checked={blind}
        onChange={(e) => setBlind(e.target.checked)}
      />
      <NumberInput
        label="Variance tolerance % (blank = warehouse default)"
        min={0}
        step="0.1"
        value={tolerance}
        onChange={(e) => setTolerance(e.target.value)}
      />
      <div className="wms-form-actions">
        <button type="button" className="wms-btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="wms-btn primary" disabled={!name.trim() || isLoading}>
          Create plan
        </button>
      </div>
    </form>
  );
}
