import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useSkuQuery } from '../../api/warehouseApi';
import type { SkuBatch, SkuStockRow } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  ExpiryBadge,
  KpiCard,
  PageHeader,
  PermissionGate,
  Skeleton,
  StatusBadge,
  Tabs,
  humanise,
} from '../../components';
import { formatDateTime, formatPaise, formatQty, skuFlags } from '../page-utils';

type Tab = 'overview' | 'stock' | 'batches';

/** SKU detail: attributes, barcodes, bundle components, stock by location, batches (P2-FE-05). */
export function SkuDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const { data: sku, error, refetch } = useSkuQuery(id);
  const [tab, setTab] = useState<Tab>('overview');

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (!sku) return <Skeleton lines={8} />;

  const totals = sku.stock.reduce(
    (acc, s) => ({
      onHand: acc.onHand + s.onHand,
      available: acc.available + s.available,
      reserved: acc.reserved + s.reserved,
      qcHold: acc.qcHold + s.qcHold,
    }),
    { onHand: 0, available: 0, reserved: 0, qcHold: 0 },
  );
  const showCost = sku.standardCostPaise !== undefined;
  const dims =
    sku.lengthMm && sku.widthMm && sku.heightMm
      ? `${sku.lengthMm} × ${sku.widthMm} × ${sku.heightMm} mm`
      : '—';

  const stockColumns: Column<SkuStockRow>[] = [
    { key: 'location', header: 'Location', render: (s) => `${s.locationCode} · ${s.locationName}` },
    { key: 'kind', header: 'Kind', render: (s) => humanise(s.locationKind) },
    { key: 'onHand', header: 'On hand', numeric: true, render: (s) => formatQty(s.onHand) },
    { key: 'available', header: 'Available', numeric: true, render: (s) => formatQty(s.available) },
    {
      key: 'sellable',
      header: 'Available for sale',
      numeric: true,
      render: (s) => formatQty(s.availableForSale),
    },
    { key: 'reserved', header: 'Reserved', numeric: true, render: (s) => formatQty(s.reserved) },
    { key: 'received', header: 'Received', numeric: true, render: (s) => formatQty(s.received) },
    { key: 'qc', header: 'QC hold', numeric: true, render: (s) => formatQty(s.qcHold) },
    { key: 'damaged', header: 'Damaged', numeric: true, render: (s) => formatQty(s.damaged) },
    { key: 'returned', header: 'Returned', numeric: true, render: (s) => formatQty(s.returned) },
    { key: 'transit', header: 'In transit', numeric: true, render: (s) => formatQty(s.inTransit) },
    { key: 'moved', header: 'Last movement', render: (s) => formatDateTime(s.lastMovementAt) },
  ];
  const batchColumns: Column<SkuBatch>[] = [
    { key: 'batch', header: 'Batch', render: (b) => b.batchNo },
    { key: 'mfg', header: 'Manufactured', render: (b) => b.manufacturedOn ?? '—' },
    {
      key: 'expiry',
      header: 'Expiry',
      render: (b) =>
        b.expiresOn ? (
          <>
            {b.expiresOn} <ExpiryBadge expiresOn={b.expiresOn} />
          </>
        ) : (
          '—'
        ),
    },
    { key: 'received', header: 'Received', render: (b) => b.receivedOn },
    { key: 'status', header: 'Status', render: (b) => <StatusBadge status={b.status} /> },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Unit cost',
            numeric: true,
            render: (b: SkuBatch) => formatPaise(b.unitCostPaise),
          },
        ]
      : []),
    { key: 'onHand', header: 'On hand', numeric: true, render: (b) => formatQty(b.onHand) },
  ];

  return (
    <>
      <PageHeader
        title={`${sku.code} · ${sku.name}`}
        subtitle={
          <>
            <StatusBadge status={sku.status} tone={sku.status === 'active' ? 'green' : 'grey'} />{' '}
            {skuFlags(sku).map((f) => (
              <span key={f}>
                <StatusBadge status={f} tone="blue" label={f} />{' '}
              </span>
            ))}
          </>
        }
        crumbs={[
          { label: 'Catalogue', to: '/warehouse/catalogue/skus' },
          { label: 'SKUs', to: '/warehouse/catalogue/skus' },
          { label: sku.code },
        ]}
        actions={
          <PermissionGate permission="wms.setup.manage">
            <Link className="wms-btn" to={`/warehouse/catalogue/skus/${sku.id}/edit`}>
              Edit SKU
            </Link>
          </PermissionGate>
        }
      />
      <div className="wms-grid">
        <KpiCard label="On hand" value={formatQty(totals.onHand)} />
        <KpiCard label="Available" value={formatQty(totals.available)} />
        <KpiCard label="Reserved" value={formatQty(totals.reserved)} />
        <KpiCard label="QC hold" value={formatQty(totals.qcHold)} />
      </div>
      <Tabs
        label="SKU sections"
        tabs={[
          { value: 'overview', label: 'Overview' },
          { value: 'stock', label: 'Stock by location', count: sku.stock.length },
          { value: 'batches', label: 'Batches', count: sku.batches.length },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'overview' && (
        <div className="wms-two-col">
          <section className="wms-card">
            <h2>Attributes</h2>
            <dl className="wms-dl">
              <dt>Category</dt>
              <dd>{[sku.category, sku.subCategory].filter(Boolean).join(' › ')}</dd>
              <dt>Brand</dt>
              <dd>{sku.brand ?? '—'}</dd>
              <dt>Item class</dt>
              <dd>{humanise(sku.itemClass)}</dd>
              <dt>Unit</dt>
              <dd>{sku.uom}</dd>
              <dt>Weight</dt>
              <dd>
                {sku.weightG ? `${formatQty(sku.weightG)} g` : '—'}
                {sku.weightNeedsReview && (
                  <>
                    {' '}
                    <StatusBadge status="review" tone="amber" label="Needs review" />
                  </>
                )}
              </dd>
              <dt>Dimensions</dt>
              <dd>{dims}</dd>
              <dt>HSN</dt>
              <dd>{sku.hsnCode ?? '—'}</dd>
              <dt>MRP</dt>
              <dd>{formatPaise(sku.mrpPaise)}</dd>
              {showCost && (
                <>
                  <dt>Standard cost</dt>
                  <dd>{formatPaise(sku.standardCostPaise)}</dd>
                </>
              )}
              <dt>ABC class</dt>
              <dd>{sku.abcClass ?? '—'}</dd>
              <dt>Min shelf life at receipt</dt>
              <dd>{sku.minShelfLifeDays ? `${sku.minShelfLifeDays} days` : '—'}</dd>
            </dl>
          </section>
          <div>
            <section className="wms-card">
              <h2>Barcodes</h2>
              {sku.barcodes.length ? (
                <table className="wms-table">
                  <thead>
                    <tr>
                      <th>Barcode</th>
                      <th>Kind</th>
                      <th className="num">Units</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sku.barcodes.map((b) => (
                      <tr key={b.barcode}>
                        <td>
                          <code>{b.barcode}</code>
                        </td>
                        <td>{humanise(b.kind)}</td>
                        <td className="num">{b.qtyPer}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="wms-muted">No barcodes; this SKU cannot be scanned.</p>
              )}
            </section>
            {sku.isBundle && (
              <section className="wms-card">
                <h2>Bundle components</h2>
                <ul>
                  {sku.components.map((c) => (
                    <li key={c.id}>
                      {c.qty} × <Link to={`/warehouse/catalogue/skus/${c.id}`}>{c.code}</Link>{' '}
                      {c.name}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
      {tab === 'stock' && (
        <DataTable
          columns={stockColumns}
          rows={sku.stock}
          rowKey={(s) => s.locationId}
          emptyTitle="No stock anywhere yet"
          emptyHint="Stock arrives with receiving (P5) or opening balances."
        />
      )}
      {tab === 'batches' && (
        <DataTable
          columns={batchColumns}
          rows={sku.batches}
          rowKey={(b) => b.id}
          emptyTitle={
            sku.isBatchTracked ? 'No batches received yet' : 'This SKU is not batch tracked'
          }
        />
      )}
    </>
  );
}
