import { useRunTransferAlertsMutation, useTransfersQuery } from '../../api/warehouseApi';
import {
  Checkbox,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { resultError } from '../outbound/outbound-utils';
import { useListParams } from '../page-utils';
import { transferColumns } from './transfer-columns';
import { TransfersNav } from './TransfersKit';

/** In transit (spec §7.8): dispatched STNs not yet received; overdue beyond expected days + 3. */
export function InTransitPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const toast = useToast();
  const list = useListParams({ sort: 'expected_arrival_on:asc' });
  const canApprove = usePermission('wms.transfers.approve');
  const overdue = list.get('overdue') === 'true';
  const [runAlerts, { isLoading }] = useRunTransferAlertsMutation();
  const { data, isFetching, error, refetch } = useTransfersQuery({
    ...list.query(['q', 'overdue']),
    location_id: locationId || undefined,
    status: 'in_transit',
  });

  const check = async (): Promise<void> => {
    const result = await runAlerts();
    const err = resultError(result);
    if (err) toast(err, 'error');
    else if ('data' in result && result.data)
      toast(`${result.data.alerted} overdue transfer(s) flagged`, 'success');
  };

  return (
    <>
      <PageHeader
        title="In transit"
        subtitle="Dispatched transfers on the road. Overdue = past the expected days plus 3."
        crumbs={[{ label: 'Transfers', to: '/warehouse/transfers' }, { label: 'In transit' }]}
        actions={
          canApprove && (
            <button
              type="button"
              className="wms-btn"
              disabled={isLoading}
              onClick={() => void check()}
            >
              Check overdue now
            </button>
          )
        }
      />
      <TransfersNav />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (overdue ? 1 : 0)}
        onClear={() => list.set({ q: '', overdue: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="STN or challan"
        />
        <Checkbox
          label="Overdue only"
          checked={overdue}
          onChange={(e) => list.set({ overdue: e.target.checked ? 'true' : '' })}
        />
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
            emptyTitle="Nothing in transit"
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
