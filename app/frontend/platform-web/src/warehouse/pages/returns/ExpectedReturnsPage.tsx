import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ExpectedReturn } from '../../api/types';
import {
  useExpectedReturnsQuery,
  useStartReturnReceiptMutation,
  useStubReturnsMutation,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { clientEventId } from '../inbound/inbound-utils';
import { resultError } from '../outbound/outbound-utils';
import { formatQty, useListParams } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { formatDate } from '../p9-utils';
import { ReturnsNav, SourceBadge } from './ReturnsKit';

type View = 'expected' | 'received' | 'cancelled' | 'all';
const VIEWS: { value: View; label: string }[] = [
  { value: 'expected', label: 'Expected' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

/**
 * Expected returns (spec §7.6): customer returns approved in OMS and RTOs on their way back.
 * Receive starts a return receipt against the expected return.
 */
export function ExpectedReturnsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const navigate = useNavigate();
  const list = useListParams({ sort: 'created_at:desc' });
  const canReceive = usePermission('wms.returns.receive');
  const view = (list.get('view') || 'expected') as View;
  const kind = list.get('kind');
  const { data, isFetching, error, refetch } = useExpectedReturnsQuery({
    ...list.query(['q', 'kind']),
    location_id: locationId || undefined,
    status: view === 'all' ? undefined : view,
  });
  const [start, { isLoading: starting }] = useStartReturnReceiptMutation();
  const [stub, { isLoading: stubbing }] = useStubReturnsMutation();
  const canStub = usePermission('wms.setup.manage') && import.meta.env.DEV && !!locationId;
  const toast = useToast();

  const addTestReturns = async (): Promise<void> => {
    const result = await stub({ locationId, returns: 3, rtos: 2 });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      const n = result.data.created.length;
      toast(
        n
          ? `${n} test return${n === 1 ? '' : 's'} added`
          : 'No dispatched orders left to return in this warehouse',
        n ? 'success' : 'error',
      );
    }
  };
  const [failure, setFailure] = useState<string | null>(null);

  const receive = async (r: ExpectedReturn): Promise<void> => {
    const result = await start({
      locationId: r.locationId,
      expectedReturnId: r.id,
      clientEventId: clientEventId('return-start'),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      navigate(`/warehouse/returns/receipts/${result.data.id}`);
  };

  const columns: Column<ExpectedReturn>[] = [
    {
      key: 'awb',
      header: 'AWB / order',
      render: (r) => (
        <>
          <strong>{r.awb ?? '—'}</strong>
          <div className="wms-muted">
            Order {r.orderNo ?? r.orderId}
            {r.omsReturnId ? ` · return ${r.omsReturnId}` : ''}
          </div>
        </>
      ),
    },
    { key: 'kind', header: 'Kind', render: (r) => <SourceBadge kind={r.kind} /> },
    {
      key: 'lines',
      header: 'Items',
      render: (r) => (
        <>
          {formatQty(r.unitCount)} unit(s)
          <div className="wms-muted">
            {r.lines
              .slice(0, 3)
              .map((l) => `${l.skuCode} × ${l.qty}`)
              .join(', ')}
            {r.lines.length > 3 ? ` +${r.lines.length - 3} more` : ''}
          </div>
        </>
      ),
    },
    {
      key: 'expected_on',
      header: 'Expected',
      sortable: true,
      render: (r) => (
        <>
          {formatDate(r.expectedOn)}
          <div className="wms-muted">{r.ageDays} day(s) old</div>
        </>
      ),
    },
    { key: 'location', header: 'Location', render: (r) => r.locationCode },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <>
          <P9Status status={r.status} />
          {r.receiptId && (
            <div>
              <Link to={`/warehouse/returns/receipts/${r.receiptId}`}>{r.receiptNo}</Link>
            </div>
          )}
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        r.status === 'expected' && canReceive ? (
          r.receiptId ? (
            <Link className="wms-btn" to={`/warehouse/returns/receipts/${r.receiptId}`}>
              Continue
            </Link>
          ) : (
            <button
              type="button"
              className="wms-btn primary"
              disabled={starting}
              onClick={() => void receive(r)}
            >
              Receive
            </button>
          )
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Expected returns"
        subtitle="Customer returns approved in OMS and RTOs coming back. Receive one to start grading."
        crumbs={[{ label: 'Returns' }, { label: 'Expected returns' }]}
        actions={
          <>
            {canStub && (
              <button
                type="button"
                className="wms-btn"
                disabled={stubbing}
                title="Development only: creates expected returns and RTOs as OMS would"
                onClick={() => void addTestReturns()}
              >
                Add test returns
              </button>
            )}
            {canReceive && (
              <Link className="wms-btn primary" to="/warehouse/returns/receive">
                Receive return / RTO
              </Link>
            )}
          </>
        }
      />
      <ReturnsNav />
      <Tabs
        label="Expected return status"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (kind ? 1 : 0)}
        onClear={() => list.set({ q: '', kind: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="AWB, order or return id"
        />
        <select aria-label="Kind" value={kind} onChange={(e) => list.set({ kind: e.target.value })}>
          <option value="">Returns and RTOs</option>
          <option value="return">Customer returns</option>
          <option value="rto">RTOs</option>
        </select>
      </FilterBar>
      {failure && <ActionError message={failure} />}
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(r) => r.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No expected returns"
            emptyHint="Returns appear here when OMS approves a return or a shipment turns RTO."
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
