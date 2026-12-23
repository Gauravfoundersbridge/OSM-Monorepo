import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ManifestRow, ManifestStatus } from '../../api/types';
import {
  useDispatchCouriersQuery,
  useManifestsQuery,
  useOpenManifestMutation,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { ManifestStatusBadge, OutboundNav } from './OutboundKit';

const VIEWS: { value: ManifestStatus; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed, awaiting signature' },
  { value: 'dispatched', label: 'Dispatched' },
];

const FILTERS = ['q', 'courier_account_id'];

/**
 * Manifests (spec §7.5, task.md P8-FE-01): one open manifest per courier per warehouse.
 * Packages are scanned onto it, it is closed (exceptions accepted with a reason) and the
 * courier's signature dispatches it.
 */
export function ManifestsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const status = (list.get('status') || 'open') as ManifestStatus;
  const canScan = usePermission('wms.dispatch.scan');
  const [opening, setOpening] = useState(false);
  const { data, isFetching, error, refetch } = useManifestsQuery({
    ...list.query(FILTERS),
    status,
    location_id: locationId || undefined,
  });

  const columns: Column<ManifestRow>[] = [
    {
      key: 'manifest_no',
      header: 'Manifest',
      sortable: true,
      render: (m) => (
        <>
          <Link to={`/warehouse/outbound/manifests/${m.id}`}>{m.manifestNo}</Link>
          <div className="wms-muted">{m.locationCode}</div>
        </>
      ),
    },
    { key: 'courier', header: 'Courier', render: (m) => m.courierAccountId },
    {
      key: 'scanned',
      header: 'Scanned · to scan',
      numeric: true,
      render: (m) => (
        <>
          {formatQty(m.scannedCount)}{' '}
          <span className="wms-muted">· {formatQty(m.pendingCount)}</span>
        </>
      ),
    },
    {
      key: 'exceptions',
      header: 'Exceptions',
      numeric: true,
      render: (m) => (m.exceptionCount ? formatQty(m.exceptionCount) : '—'),
    },
    {
      key: 'created_at',
      header: 'Opened',
      sortable: true,
      render: (m) => (
        <>
          {formatDateTime(m.createdAt)}
          {m.createdByName && <div className="wms-muted">{m.createdByName}</div>}
        </>
      ),
    },
    {
      key: 'closed',
      header: 'Closed · dispatched',
      render: (m) => (
        <>
          {formatDateTime(m.closedAt)}
          {m.dispatchedAt && (
            <div className="wms-muted">
              dispatched {formatDateTime(m.dispatchedAt)}
              {m.courierRepName ? ` · ${m.courierRepName}` : ''}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (m) => <ManifestStatusBadge status={m.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Manifests"
        subtitle="Scan packed boxes onto their courier’s manifest, close it, and take the courier’s signature to dispatch."
        crumbs={[{ label: 'Outbound' }, { label: 'Manifests' }]}
        actions={
          canScan && (
            <button type="button" className="wms-btn primary" onClick={() => setOpening(true)}>
              Open manifest
            </button>
          )
        }
      />
      <OutboundNav />
      <Tabs
        label="Manifest status"
        tabs={VIEWS}
        value={status}
        onChange={(v) => list.set({ status: v === 'open' ? '' : v })}
      />
      <FilterBar
        activeCount={FILTERS.filter((k) => list.get(k)).length}
        onClear={() => list.set({ q: '', courier_account_id: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Manifest number"
        />
        <TextInput
          label="Courier"
          value={list.get('courier_account_id')}
          placeholder="Courier account"
          onChange={(e) => list.set({ courier_account_id: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(m) => m.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={`No ${status === 'closed' ? 'closed' : status} manifests`}
            emptyHint={status === 'open' ? 'Open a manifest for a courier to start.' : undefined}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {opening && <OpenManifestModal locationId={locationId} onClose={() => setOpening(false)} />}
    </>
  );
}

/** Pick a courier with packed boxes; its open manifest is reused if one exists. */
function OpenManifestModal({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const report = useResultToast();
  const { data: couriers, isFetching } = useDispatchCouriersQuery(locationId || undefined, {
    skip: !locationId,
  });
  const [open, { isLoading }] = useOpenManifestMutation();
  const [courier, setCourier] = useState('');
  const [omsManifestId, setOmsManifestId] = useState('');
  const chosen = couriers?.find((c) => c.courierAccountId === courier);

  const submit = async (): Promise<void> => {
    if (chosen?.openManifestId) {
      navigate(`/warehouse/outbound/manifests/${chosen.openManifestId}`);
      return;
    }
    const result = await open({
      locationId,
      courierAccountId: courier,
      omsManifestId: omsManifestId.trim() || undefined,
    });
    if ('data' in result && result.data) {
      report(result, `Manifest ${result.data.manifestNo} open`);
      navigate(`/warehouse/outbound/manifests/${result.data.id}`);
    } else report(result, '');
  };

  return (
    <Modal
      open
      title="Open manifest"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!locationId || !courier || isLoading}
            onClick={() => void submit()}
          >
            {chosen?.openManifestId ? `Go to ${chosen.openManifestNo}` : 'Open manifest'}
          </button>
        </>
      }
    >
      {!locationId ? (
        <p className="wms-muted">Choose a warehouse in the header first.</p>
      ) : (
        <>
          <Select
            label="Courier"
            value={courier}
            placeholder={isFetching ? 'Loading…' : 'Choose a courier'}
            options={(couriers ?? []).map((c) => ({
              value: c.courierAccountId,
              label: `${c.courierAccountId} · ${c.packedPackages} packed box(es)${
                c.openManifestNo ? ` · ${c.openManifestNo} open` : ''
              }`,
            }))}
            onChange={(e) => setCourier(e.target.value)}
          />
          {!chosen?.openManifestId && (
            <TextInput
              label="OMS manifest id (optional)"
              value={omsManifestId}
              onChange={(e) => setOmsManifestId(e.target.value)}
            />
          )}
          {couriers && couriers.length === 0 && (
            <p className="wms-muted">No courier has packed boxes waiting.</p>
          )}
        </>
      )}
    </Modal>
  );
}
