import { Link } from 'react-router-dom';
import type { Transfer } from '../../api/types';
import { useTransfersQuery } from '../../api/warehouseApi';
import { Column, DataTable, ErrorState, PageHeader, usePermission } from '../../components';
import { RequireLocation } from '../RequireLocation';
import { transferColumns } from './transfer-columns';
import { TransfersNav } from './TransfersKit';

/** Receive transfer: STNs in transit to the current warehouse, each linking to its receive form. */
export function ReceiveTransfersPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Receive transfer"
        subtitle="Transfers on their way to this warehouse. Open one to count what arrived."
        crumbs={[{ label: 'Transfers', to: '/warehouse/transfers' }, { label: 'Receive transfer' }]}
      />
      <TransfersNav />
      <RequireLocation>{(locationId) => <Incoming locationId={locationId} />}</RequireLocation>
    </>
  );
}

function Incoming({ locationId }: { locationId: string }): JSX.Element {
  const canReceive = usePermission('wms.transfers.receive');
  const { data, isFetching, error, refetch } = useTransfersQuery({
    location_id: locationId,
    direction: 'incoming',
    status: 'in_transit',
    sort: 'expected_arrival_on:asc',
    page_size: 100,
  });
  const columns: Column<Transfer>[] = [
    ...transferColumns().filter((c) => c.key !== 'created_at'),
    {
      key: 'actions',
      header: '',
      render: (t) =>
        canReceive ? (
          <Link className="wms-btn primary" to={`/warehouse/transfers/${t.id}#receive`}>
            Receive
          </Link>
        ) : null,
    },
  ];
  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  return (
    <DataTable
      columns={columns}
      rows={data?.data}
      rowKey={(t) => t.id}
      loading={isFetching && !data}
      emptyTitle="Nothing in transit to this warehouse"
    />
  );
}
