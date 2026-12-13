import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useDashboardSummaryQuery,
  usePingEventMutation,
  useSystemStatusQuery,
  useWarehousesQuery,
} from '../api/warehouseApi';
import type { DashboardSummary } from '../api/types';
import type { Tone } from '../components/kit-utils';
import {
  ErrorState,
  KpiCard,
  PageHeader,
  PermissionGate,
  Skeleton,
  StatusBadge,
  useToast,
} from '../components';

const fmt = new Intl.NumberFormat('en-IN');

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

/**
 * Warehouse dashboard (task.md §10 / spec §13). Stock, bin and expiry KPIs are live
 * aggregates from GET /wms/dashboard/summary (P3), inbound from P5. KPIs whose data arrives in a later phase
 * show that phase instead of a fake number.
 */
const LATER_KPIS: { label: string; from: string }[] = [
  { label: 'Outbound by stage vs cut-off', from: 'P7' },
  { label: 'Short picks', from: 'P7' },
  { label: 'Count variances pending', from: 'P9' },
  { label: 'Returns pending grading', from: 'P9' },
  { label: 'Station health', from: 'P6' },
];

const BUCKETS: { key: DashboardSummary['expiry'][number]['bucket']; label: string; tone: Tone }[] =
  [
    { key: 'expired', label: 'Expired', tone: 'red' },
    { key: 'lt30', label: '≤ 30 days', tone: 'orange' },
    { key: '30to90', label: '31–90 days', tone: 'amber' },
    { key: 'gt90', label: '> 90 days', tone: 'green' },
  ];

const REASON_LABELS: Record<string, string> = {
  opening_balance: 'Opening balance',
  putaway: 'Put-away',
  move: 'Move',
  replenish: 'Replenishment',
  adjust_damage: 'Damage',
  return_receipt: 'Return receipt',
  transfer_out: 'Transfer out',
  transfer_in: 'Transfer in',
  reserve: 'Reserve (pinned)',
  unreserve: 'Unreserve',
};

/** Stock by state: one series of magnitudes, so one hue; values are printed as text. */
function StockByState({ stock }: { stock: DashboardSummary['stock'] }): JSX.Element {
  const rows: [string, number][] = [
    ['Available (sellable)', stock.sellableAvailable],
    ['Available (not sellable)', Math.max(stock.available - stock.sellableAvailable, 0)],
    ['Reserved (pinned to bins)', stock.reservedPinned],
    ['Received, awaiting put-away', stock.received],
    ['QC hold', stock.qcHold],
    ['Damaged', stock.damaged],
    ['Returned', stock.returned],
    ['In transit', stock.inTransit],
    ['Picked / packed', stock.picked + stock.packed],
  ];
  const max = Math.max(...rows.map(([, v]) => v), 1);
  return (
    <table className="wms-bars" aria-label="Units by stock state">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td className="bar">
              <span
                className="fill"
                style={{ width: `${(value / max) * 100}%` }}
                title={`${label}: ${fmt.format(value)} units`}
              />
            </td>
            <td className="num">{fmt.format(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LiveKpis(): JSX.Element {
  const [scope, setScope] = useState('');
  const warehouses = useWarehousesQuery({ page_size: 50 });
  const summary = useDashboardSummaryQuery(scope, { pollingInterval: 30_000 });
  const d = summary.data;
  const expiry = (key: string) => d?.expiry.find((e) => e.bucket === key);
  const nearExpiry = (expiry('lt30')?.batches ?? 0) + (expiry('expired')?.batches ?? 0);
  return (
    <>
      <div className="wms-section-title wms-row-between">
        <span>Stock (live)</span>
        <label className="wms-inline-field">
          Scope{' '}
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            aria-label="Dashboard scope"
          >
            <option value="">All my locations</option>
            {warehouses.data?.data.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </label>
      </div>
      {summary.isLoading && (
        <div className="wms-card">
          <Skeleton lines={4} />
        </div>
      )}
      {summary.error && !d && (
        <div className="wms-card">
          <ErrorState
            message={summary.error.message ?? 'Request failed'}
            onRetry={() => summary.refetch()}
          />
        </div>
      )}
      {d && (
        <>
          <div className="wms-grid">
            <KpiCard
              label="Units on hand"
              value={fmt.format(d.stock.onHand)}
              hint={`${d.stock.skusInStock} SKUs in stock`}
            />
            <KpiCard
              label="Available to promise"
              value={fmt.format(d.stock.availableToPromise)}
              hint={`Sellable ${fmt.format(d.stock.sellableAvailable)} − open reservations`}
            />
            <KpiCard
              label="Active reservations"
              value={fmt.format(d.reservations.active)}
              hint={`${fmt.format(d.reservations.qty)} units · ${d.reservations.expiringSoon} expiring within 2 h`}
            />
            <KpiCard
              label="Negative-risk SKUs"
              value={d.stock.negativeRiskSkus}
              hint="Reservations exceed sellable stock"
            />
            <KpiCard
              label="Bin utilisation"
              value={`${d.bins.avgUtilisationPct}%`}
              hint={`${fmt.format(d.bins.occupied)} of ${fmt.format(d.bins.total)} bins occupied · ${d.bins.full} full · ${d.bins.overCapacity} over · ${d.bins.blocked} blocked`}
            />
            <KpiCard
              label="Near-expiry batches"
              value={nearExpiry}
              hint={`${expiry('expired')?.batches ?? 0} expired · ${expiry('lt30')?.batches ?? 0} within 30 days`}
            />
            {d.inventoryValuePaise !== undefined && (
              <KpiCard
                label="Inventory value (FIFO)"
                value={inr.format(Number(d.inventoryValuePaise) / 100)}
                hint="Σ remaining cost layers"
              />
            )}
          </div>
          {d.inbound && (
            <div className="wms-grid">
              <KpiCard
                label="Inbound today"
                value={
                  <Link to="/warehouse/inbound/expected?view=today">
                    {fmt.format(d.inbound.receivedTodayQty)} /{' '}
                    {fmt.format(d.inbound.expectedTodayQty)}
                  </Link>
                }
                hint={`Units received vs expected · ${d.inbound.expectedToday} receipts due · ${d.inbound.overdue} overdue`}
              />
              <KpiCard
                label="Receiving in progress"
                value={<Link to="/warehouse/inbound/grns?view=open">{d.inbound.openGrns}</Link>}
                hint={
                  d.inbound.excessPending
                    ? `${d.inbound.excessPending} waiting for excess approval`
                    : 'GRNs being counted'
                }
              />
              <KpiCard
                label="QC queue"
                value={<Link to="/warehouse/inbound/qc">{d.inbound.qcPending}</Link>}
                hint="Lines in QC hold, not sellable"
              />
              <KpiCard
                label="Put-away open"
                value={
                  <Link to="/warehouse/inbound/putaway?view=open">{d.inbound.putawayOpen}</Link>
                }
                hint={
                  d.inbound.putawayAgeing.tasks
                    ? `⚠ ${d.inbound.putawayAgeing.tasks} ageing (${fmt.format(d.inbound.putawayAgeing.units)} units)`
                    : 'Nothing ageing'
                }
              />
            </div>
          )}
          {d.inbound && d.inbound.putawayAgeing.tasks > 0 && (
            <div className="wms-banner warn" role="alert">
              {d.inbound.putawayAgeing.tasks} put-away tasks (
              {fmt.format(d.inbound.putawayAgeing.units)} units) have been waiting longer than the
              warehouse limit. Received stock is not sellable until it is put away.{' '}
              <Link to="/warehouse/inbound/putaway?view=ageing">See ageing tasks</Link>
            </div>
          )}
          {d.operations && (
            <div className="wms-grid">
              <KpiCard
                label="Active holds"
                value={<Link to="/warehouse/inventory/holds">{d.operations.activeHolds}</Link>}
                hint={`${fmt.format(d.operations.heldQty)} units held out of sellable`}
              />
              <KpiCard
                label="Adjustments awaiting approval"
                value={
                  <Link to="/warehouse/inventory/adjustments?view=pending_approval">
                    {d.operations.pendingApprovals}
                  </Link>
                }
                hint={`${d.operations.openAdjustments} draft or ready to post`}
              />
              <KpiCard
                label="Open move tasks"
                value={<Link to="/warehouse/inventory/moves">{d.operations.openMoves}</Link>}
                hint={`${d.operations.openReplenishment} replenishment tasks open`}
              />
              <KpiCard
                label="Blocked / recalled batches"
                value={
                  <Link to="/warehouse/inventory/batches?window=all&status=blocked">
                    {d.operations.blockedBatches}
                  </Link>
                }
                hint="Not sellable at any location"
              />
            </div>
          )}
          <div className="wms-two-col">
            <div className="wms-card">
              <h2>Units by stock state</h2>
              <StockByState stock={d.stock} />
            </div>
            <div className="wms-card">
              <h2>Batches by expiry</h2>
              <table className="wms-table">
                <thead>
                  <tr>
                    <th>Bucket</th>
                    <th className="num">Batches</th>
                    <th className="num">Units</th>
                  </tr>
                </thead>
                <tbody>
                  {BUCKETS.map((b) => (
                    <tr key={b.key}>
                      <td>
                        <StatusBadge status={b.key} tone={b.tone} label={b.label} />
                      </td>
                      <td className="num">{fmt.format(expiry(b.key)?.batches ?? 0)}</td>
                      <td className="num">{fmt.format(expiry(b.key)?.qty ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h2 style={{ marginTop: 16 }}>Movements, last 7 days</h2>
              {d.movements.length === 0 ? (
                <p className="wms-muted">No stock movements in the last 7 days.</p>
              ) : (
                <table className="wms-table">
                  <thead>
                    <tr>
                      <th>Reason</th>
                      <th className="num">Postings</th>
                      <th className="num">Units</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.movements.map((m) => (
                      <tr key={m.reasonCode}>
                        <td>{REASON_LABELS[m.reasonCode] ?? m.reasonCode}</td>
                        <td className="num">{fmt.format(m.postings)}</td>
                        <td className="num">{fmt.format(m.qty)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
          {d.negativeRisk.length > 0 && (
            <div className="wms-card" style={{ marginTop: 16 }}>
              <h2>Negative risk: reservations exceed sellable stock</h2>
              <table className="wms-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Location</th>
                    <th className="num">Sellable</th>
                    <th className="num">Reserved</th>
                    <th className="num">Short by</th>
                  </tr>
                </thead>
                <tbody>
                  {d.negativeRisk.map((r) => (
                    <tr key={`${r.skuId}-${r.locationCode}`}>
                      <td>
                        <Link to={`/warehouse/catalogue/skus/${r.skuId}`}>{r.skuCode}</Link>{' '}
                        <span className="wms-muted">{r.skuName}</span>
                      </td>
                      <td>{r.locationCode}</td>
                      <td className="num">{fmt.format(r.sellableAvailable)}</td>
                      <td className="num">{fmt.format(r.reservedUnpinned)}</td>
                      <td className="num">
                        <StatusBadge
                          status="short"
                          tone="red"
                          label={fmt.format(r.reservedUnpinned - r.sellableAvailable)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

export function DashboardPage(): JSX.Element {
  const status = useSystemStatusQuery(undefined, { pollingInterval: 10_000 });
  const [ping, pingState] = usePingEventMutation();
  const toast = useToast();
  const data = status.data;
  const rows = (name: string): number | undefined =>
    data?.database.tables.find((t) => t.name === name)?.rows;

  const sendPing = async (): Promise<void> => {
    const result = await ping();
    if ('data' in result && result.data)
      toast(`Event ${result.data.eventId.slice(0, 8)}… written to the outbox`);
    else if ('error' in result)
      toast(String((result.error as { message?: string }).message), 'error');
  };

  return (
    <>
      <PageHeader
        title="Warehouse dashboard"
        subtitle={
          data
            ? `${data.tenant?.name ?? 'No tenant seeded'} · ${data.phase}`
            : 'Unicommerce-style WMS · D2C OS Spec 2'
        }
        crumbs={[{ label: 'Warehouse' }, { label: 'Dashboard' }]}
        actions={
          <button
            type="button"
            className="wms-btn"
            onClick={() => status.refetch()}
            disabled={status.isFetching}
          >
            {status.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      <div className="wms-grid">
        <KpiCard
          label="WMS tables (schema wms)"
          value={data ? fmt.format(data.database.tables.length) : '—'}
          hint="Migration 0001"
        />
        <KpiCard
          label="Demo users"
          value={rows('user_location_scopes') ?? '—'}
          hint="Spec §2 roles, no credentials"
        />
        <KpiCard
          label="Events published"
          value={data ? fmt.format(data.outbox.published) : '—'}
          hint={data ? `${data.outbox.pending} pending` : undefined}
        />
        <KpiCard label="Audit entries" value={rows('audit_entries') ?? '—'} hint="Append-only" />
      </div>

      <LiveKpis />

      <div className="wms-section-title">Operations KPIs (later phases)</div>
      <div className="wms-grid">
        {LATER_KPIS.map((kpi) => (
          <KpiCard key={kpi.label} label={kpi.label} availableFrom={kpi.from} />
        ))}
      </div>

      <div className="wms-section-title">Foundation (P1)</div>
      {status.isLoading && (
        <div className="wms-card">
          <Skeleton lines={5} />
        </div>
      )}
      {status.error && !data && (
        <div className="wms-card">
          <ErrorState
            message={status.error.message ?? 'Request failed'}
            onRetry={() => status.refetch()}
          />
        </div>
      )}
      {data && (
        <div className="wms-two-col">
          <div className="wms-card">
            <h2>Service checks</h2>
            <ul className="wms-checks">
              <li>
                <StatusBadge
                  status={data.database.connected ? 'ok' : 'down'}
                  label={data.database.connected ? 'OK' : 'Down'}
                />
                PostgreSQL · schema <code>wms</code>
                <span className="detail">
                  {data.database.error ?? `${data.database.tables.length} tables`}
                </span>
              </li>
              <li>
                <StatusBadge
                  status={data.database.migrations.length > 0 ? 'ok' : 'pending'}
                  label={data.database.migrations.length > 0 ? 'OK' : 'None'}
                />
                Migrations applied
                <span className="detail">
                  {data.database.migrations.map((m) => m.name).join(', ') ||
                    'run npm run migration:run'}
                </span>
              </li>
              <li>
                <StatusBadge
                  status={data.tenant ? 'ok' : 'pending'}
                  label={data.tenant ? 'OK' : 'Missing'}
                />
                Tenant seeded
                <span className="detail">
                  {data.tenant ? `${data.tenant.name} (${data.tenant.code})` : 'run npm run seed'}
                </span>
              </li>
              <li>
                <StatusBadge
                  status={data.queue.connected ? 'ok' : 'down'}
                  label={data.queue.connected ? 'OK' : 'Down'}
                />
                Redis queue <code>{data.queue.name}</code>
                <span className="detail">
                  {data.queue.connected
                    ? `${data.queue.counts?.waiting ?? 0} waiting (consumers arrive with OMS/Books, P3+) · ${data.queue.counts?.failed ?? 0} failed`
                    : data.queue.error}
                </span>
              </li>
              <li>
                <StatusBadge
                  status={data.outbox.failing > 0 ? 'down' : 'ok'}
                  label={data.outbox.failing > 0 ? 'Failing' : 'OK'}
                />
                Outbox relay
                <span className="detail">
                  {data.outbox.published} published · {data.outbox.pending} pending ·{' '}
                  {data.outbox.failing} failing
                </span>
              </li>
            </ul>
            <PermissionGate
              permission="wms.setup.manage"
              fallback={
                <p className="wms-muted" style={{ marginBottom: 0 }}>
                  Switch to Admin or a Manager to send a test event.
                </p>
              }
            >
              <button
                type="button"
                className="wms-btn primary"
                style={{ marginTop: 12 }}
                onClick={sendPing}
                disabled={pingState.isLoading}
              >
                Send test event (outbox → queue)
              </button>
            </PermissionGate>
          </div>
          <div className="wms-card">
            <h2>Tables in schema wms</h2>
            <div className="wms-table-wrap">
              <table className="wms-table">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th className="num">Rows</th>
                  </tr>
                </thead>
                <tbody>
                  {data.database.tables.map((table) => (
                    <tr key={table.name}>
                      <td>
                        <code>{table.name}</code>
                      </td>
                      <td className="num">{fmt.format(table.rows)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="wms-muted" style={{ marginBottom: 0, fontSize: 12 }}>
              Checked{' '}
              {new Date(data.checkedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}{' '}
              IST · refreshes every 10 s
            </p>
          </div>
        </div>
      )}
    </>
  );
}
