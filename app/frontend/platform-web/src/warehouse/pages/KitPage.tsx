import { useState } from 'react';
import {
  CapacityBar,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DateInput,
  Drawer,
  EmptyState,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Skeleton,
  SortState,
  Spinner,
  StatusBadge,
  Tabs,
  TextInput,
  Tree,
  useToast,
} from '../components';

/**
 * Visual review page for the P1 component kit. The rows below are UI specimens only — they
 * exercise layouts, they are not business data and never reach the API.
 */
interface Specimen {
  id: string;
  label: string;
  state: string;
  used: number;
  capacity: number;
}
const SPECIMENS: Specimen[] = [
  { id: '1', label: 'Specimen row A', state: 'available', used: 40, capacity: 100 },
  { id: '2', label: 'Specimen row B', state: 'reserved', used: 85, capacity: 100 },
  { id: '3', label: 'Specimen row C', state: 'qc_hold', used: 100, capacity: 100 },
  { id: '4', label: 'Specimen row D', state: 'damaged', used: 112, capacity: 100 },
];
const STATES = [
  'available',
  'reserved',
  'qc_hold',
  'damaged',
  'returned',
  'in_transit',
  'scrapped',
  'blocked',
];

export function KitPage(): JSX.Element {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortState>({ field: 'label', direction: 'asc' });
  const [page, setPage] = useState({ page: 1, size: 25 });
  const [tab, setTab] = useState<'overview' | 'contents' | 'history'>('overview');
  const [drawer, setDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const day = 86_400_000;
  const today = new Date();
  const iso = (offset: number): string =>
    new Date(today.getTime() + offset * day).toISOString().slice(0, 10);

  const rows = [...SPECIMENS]
    .filter((r) => r.label.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const key = sort.field as keyof Specimen;
      const cmp = String(a[key]).localeCompare(String(b[key]), undefined, { numeric: true });
      return sort.direction === 'asc' ? cmp : -cmp;
    });

  return (
    <>
      <PageHeader
        title="UI kit"
        subtitle="Shared components for every warehouse screen (task.md P1-FE-03). Specimens only."
        crumbs={[{ label: 'Warehouse', to: '/warehouse/dashboard' }, { label: 'UI kit' }]}
      />

      <div className="wms-card">
        <h2>Status badges and expiry chips</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {STATES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <ExpiryBadge expiresOn={iso(-3)} />
          <ExpiryBadge expiresOn={iso(20)} />
          <ExpiryBadge expiresOn={iso(75)} />
          <ExpiryBadge expiresOn={iso(200)} />
        </div>
      </div>

      <div className="wms-card">
        <h2>Data table with search, filters, sort, expand and pagination</h2>
        <FilterBar activeCount={search ? 1 : 0} onClear={() => setSearch('')}>
          <SearchInput value={search} onSearch={setSearch} placeholder="Search specimens…" />
        </FilterBar>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          sort={sort}
          onSort={setSort}
          emptyTitle="No matches"
          columns={[
            { key: 'label', header: 'Label', sortable: true, render: (r) => r.label },
            {
              key: 'state',
              header: 'State',
              sortable: true,
              render: (r) => <StatusBadge status={r.state} />,
            },
            { key: 'used', header: 'Used', numeric: true, sortable: true, render: (r) => r.used },
            {
              key: 'capacity',
              header: 'Utilisation',
              render: (r) => <CapacityBar used={r.used} capacity={r.capacity} />,
            },
          ]}
          renderExpanded={(r) => (
            <span className="wms-muted">
              Expanded detail for {r.label} (bins and batches in P4).
            </span>
          )}
        />
        <Pagination
          page={page.page}
          pageSize={page.size}
          total={rows.length}
          onChange={(p, s) => setPage({ page: p, size: s })}
        />
      </div>

      <div className="wms-two-col">
        <div className="wms-card">
          <h2>Form fields</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            <TextInput
              label="Code"
              placeholder="A-01-01-A-1"
              hint="Uppercase letters, digits and dashes"
            />
            <TextInput
              label="Code (invalid)"
              defaultValue="a 01"
              error="Code must match ^[A-Z0-9-]{1,32}$"
            />
            <NumberInput label="Capacity (units)" defaultValue={120} />
            <DateInput label="Expiry date" />
            <Select
              label="Zone kind"
              placeholder="Select…"
              options={[
                { value: 'pick', label: 'Pick' },
                { value: 'bulk', label: 'Bulk' },
              ]}
            />
            <Checkbox label="Mixed SKU allowed" />
          </div>
        </div>
        <div className="wms-card">
          <h2>Tabs, tree, overlays, feedback</h2>
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'overview', label: 'Overview' },
              { value: 'contents', label: 'Contents', count: 4 },
              { value: 'history', label: 'History' },
            ]}
          />
          <Tree
            defaultExpanded={['z']}
            nodes={[
              {
                id: 'z',
                label: 'Zone (specimen)',
                children: [
                  {
                    id: 'a',
                    label: 'Aisle 01',
                    children: [
                      {
                        id: 'r',
                        label: 'Rack 01',
                        children: [{ id: 'b', label: 'Bin A-01-01-A-1' }],
                      },
                    ],
                  },
                ],
              },
            ]}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" className="wms-btn" onClick={() => setDrawer(true)}>
              Open drawer
            </button>
            <button type="button" className="wms-btn danger" onClick={() => setConfirm(true)}>
              Block bin…
            </button>
            <button type="button" className="wms-btn" onClick={() => toast('Saved')}>
              Success toast
            </button>
            <button
              type="button"
              className="wms-btn"
              onClick={() => toast('CAPACITY_EXCEEDED: bin is at 104%', 'error')}
            >
              Error toast
            </button>
            <Spinner />
          </div>
        </div>
      </div>

      <div className="wms-two-col">
        <div className="wms-card">
          <EmptyState
            title="No bins yet"
            action={
              <button type="button" className="wms-btn primary">
                Create bins
              </button>
            }
          >
            Bins are created in P2.
          </EmptyState>
        </div>
        <div className="wms-card">
          <ErrorState
            message="INSUFFICIENT_AVAILABLE: 3 requested, 1 available"
            onRetry={() => toast('Retried')}
          />
        </div>
      </div>
      <div className="wms-card">
        <h2>Skeleton</h2>
        <Skeleton lines={3} />
      </div>

      <Drawer
        open={drawer}
        title="New zone"
        onClose={() => setDrawer(false)}
        footer={
          <button type="button" className="wms-btn primary" onClick={() => setDrawer(false)}>
            Save
          </button>
        }
      >
        <TextInput label="Code" />
        <p className="wms-muted">Small entity forms open in drawers (Nisha-update §11).</p>
      </Drawer>
      <ConfirmDialog
        open={confirm}
        title="Block bin?"
        message="A blocked bin takes no put-away or picks until unblocked."
        confirmLabel="Block bin"
        danger
        reasons={[
          { code: 'damaged_rack', label: 'Damaged rack' },
          { code: 'investigation', label: 'Investigation' },
        ]}
        onCancel={() => setConfirm(false)}
        onConfirm={(reason) => {
          setConfirm(false);
          toast(`Blocked (reason: ${reason})`);
        }}
      />
    </>
  );
}
