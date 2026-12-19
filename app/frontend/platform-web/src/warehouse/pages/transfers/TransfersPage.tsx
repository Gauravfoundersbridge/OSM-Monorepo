import { Link } from 'react-router-dom';
import { useTransfersQuery } from '../../api/warehouseApi';
import {
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useListParams } from '../page-utils';
import { P9_LABELS } from '../p9-utils';
import { transferColumns } from './transfer-columns';
import { TransfersNav } from './TransfersKit';

type Direction = 'all' | 'outgoing' | 'incoming';
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'outgoing', label: 'Outgoing' },
  { value: 'incoming', label: 'Incoming' },
];
const STATUSES = [
  'draft',
  'approved',
  'picking',
  'in_transit',
  'received',
  'disputed',
  'closed',
  'cancelled',
];

/** Stock transfer notes (spec §7.8): between the brand's own locations. */
export function TransfersPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canCreate = usePermission('wms.transfers.create');
  const direction = (list.get('direction') || 'all') as Direction;
  const { data, isFetching, error, refetch } = useTransfersQuery({
    ...list.query(['q', 'status']),
    location_id: locationId || undefined,
    direction: direction === 'all' ? undefined : direction,
  });

  return (
    <>
      <PageHeader
        title="Stock transfers (STNs)"
        subtitle="Move stock between your own warehouses: approve, pick, dispatch with a challan, receive."
        crumbs={[{ label: 'Transfers' }, { label: 'STNs' }]}
        actions={
          canCreate && (
            <Link className="wms-btn primary" to="/warehouse/transfers/new">
              New STN
            </Link>
          )
        }
      />
      <TransfersNav />
      <Tabs
        label="Direction"
        tabs={DIRECTIONS}
        value={direction}
        onChange={(v) => list.set({ direction: v })}
      />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (list.get('status') ? 1 : 0)}
        onClear={() => list.set({ q: '', status: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="STN or challan"
        />
        <select
          aria-label="Status"
          value={list.get('status')}
          onChange={(e) => list.set({ status: e.target.value })}
        >
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {P9_LABELS[s] ?? s.charAt(0).toUpperCase() + s.slice(1)}
            </option>
          ))}
        </select>
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={transferColumns()}
            rows={data?.data}
            rowKey={(t) => t.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No transfers"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
    </>
  );
}
