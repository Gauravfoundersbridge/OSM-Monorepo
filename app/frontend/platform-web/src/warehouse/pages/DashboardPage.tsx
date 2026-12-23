import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  useDashboardSummaryQuery,
  usePingEventMutation,
  useSystemStatusQuery,
  useWarehousesQuery,
} from '../api/warehouseApi';
import type { DashboardSummary } from '../api/types';
import type { Tone } from '../components/kit-utils';
import { formatDateTime } from './page-utils';
import {
  ErrorState,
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
 * Warehouse dashboard (task.md §10 / spec §13), client design (14 Dec): one headline strip with
 * "show all metrics", the inbound flow as a pipeline, stock by state beside what needs attention,
 * then expiry, movements and what comes next; system checks fold away at the bottom.
 * Stock, bin and expiry KPIs are live aggregates from GET /wms/dashboard/summary (P3), inbound
 * from P5, outbound by stage and short picks from P7, packing and dispatch from P8, returns,
 * counts, transfers and kitting from P9. KPIs whose
 * data arrives in a later phase
 * show that phase instead of a fake number.
 */
const LATER_KPIS: { label: string; from: string }[] = [{ label: 'Station health', from: 'P6' }];

const BUCKETS: { key: DashboardSummary['expiry'][number]['bucket']; label: string; tone: Tone }[] =
  [
    { key: 'expired', label: 'Expired', tone: 'red' },
    { key: 'lt30', label: '≤ 30 days', tone: 'orange' },
    { key: '30to90', label: '31–90 days', tone: 'amber' },
    { key: 'gt90', label: '> 90 days', tone: 'green' },
  ];

/** Outbound stages on the dashboard: ready → wave → picking → picked → packing → packed. */
const OUTBOUND_FLOW: {
  stage: 'ready' | 'waved' | 'picking' | 'picked' | 'packing' | 'packed';
  label: string;
  to: string;
}[] = [
  { stage: 'ready', label: 'Ready to pick', to: '/warehouse/outbound/ready' },
  { stage: 'waved', label: 'In a wave', to: '/warehouse/outbound/ready?status=waved' },
  { stage: 'picking', label: 'Picking', to: '/warehouse/outbound/ready?status=picking' },
  { stage: 'picked', label: 'Picked', to: '/warehouse/outbound/ready?status=picked' },
  { stage: 'packing', label: 'Packing', to: '/warehouse/outbound/pack?status=packing' },
  { stage: 'packed', label: 'Packed', to: '/warehouse/outbound/packed' },
];

/** One line under a stage: cut-off pressure first, otherwise the units in it. */
function cutoffHint(s: { units: number; pastCutoff: number; dueSoon: number }): string {
  const parts = [`${fmt.format(s.units)} units`];
  if (s.pastCutoff) parts.push(`${s.pastCutoff} past cut-off`);
  if (s.dueSoon) parts.push(`${s.dueSoon} due within 2 h`);
  return parts.join(' · ');
}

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
  receipt: 'Receipt',
  qc_accept: 'QC accepted',
  qc_reject: 'QC rejected',
  pick: 'Pick',
  pack: 'Pack',
  unpack: 'Unpack',
  dispatch: 'Dispatch',
  grade: 'Return grading',
  adjust_count: 'Count adjustment',
  adjust_found: 'Found stock',
  kit_build: 'Kit build',
  kit_break: 'Kit break',
  scrap: 'Scrap',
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

/** One cell of a headline strip: label, figure, one line of context. */
function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'warn' | 'bad';
}): JSX.Element {
  return (
    <div className={`wd-stat${tone ? ` ${tone}` : ''}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/** A "needs attention" row: what, how many, where to fix it. Zero rows read as all clear. */
function Attention({
  label,
  count,
  to,
  detail,
  tone,
}: {
  label: string;
  count: number;
  to: string;
  detail: string;
  tone: 'bad' | 'warn';
}): JSX.Element {
  const clear = count === 0;
  return (
    <li className={clear ? 'clear' : tone}>
      <span className="dot" aria-hidden="true" />
      <span className="what">
        <span className="title">{label}</span>
        <span className="detail">{clear ? 'All clear' : detail}</span>
      </span>
      <Link to={to} className="count" aria-label={`${label}: ${count}`}>
        {fmt.format(count)}
      </Link>
    </li>
  );
}

function LiveKpis({ scope }: { scope: string }): JSX.Element {
  const [allMetrics, setAllMetrics] = useState(false);
  const summary = useDashboardSummaryQuery(scope, { pollingInterval: 30_000 });
  const d = summary.data;
  const expiry = (key: string) => d?.expiry.find((e) => e.bucket === key);
  const nearExpiry = (expiry('lt30')?.batches ?? 0) + (expiry('expired')?.batches ?? 0);

  if (summary.isLoading)
    return (
      <div className="wms-card">
        <Skeleton lines={4} />
      </div>
    );
  if (summary.error && !d)
    return (
      <div className="wms-card">
        <ErrorState
          message={summary.error.message ?? 'Request failed'}
          onRetry={() => summary.refetch()}
        />
      </div>
    );
  if (!d) return <></>;

  const inbound = d.inbound;
  const ops = d.operations;
  const outbound = d.outbound;
  const packing = outbound?.packing;
  const dispatch = outbound?.dispatch;
  const returns = d.returns;
  const counts = d.counts;
  const transfers = d.transfers;
  const kitting = d.kitting;
  const stage = (key: string) => outbound?.stages.find((x) => x.stage === key);
  const pastCutoff = OUTBOUND_FLOW.reduce((n, f) => n + (stage(f.stage)?.pastCutoff ?? 0), 0);
  const nextCutoff = OUTBOUND_FLOW.map((f) => stage(f.stage)?.nextCutoffAt)
    .filter((x): x is string => !!x)
    .sort()[0];
  return (
    <>
      {/* Headline strip: the numbers a warehouse head checks first, in one row. */}
      <section className="wd-panel" aria-label="Stock (live)">
        <div className="wd-panel-head">
          <h2>
            Stock <span className="live">live · refreshes every 30 s</span>
          </h2>
          <button
            type="button"
            className="wms-btn"
            aria-expanded={allMetrics}
            onClick={() => setAllMetrics((v) => !v)}
          >
            {allMetrics ? 'Show fewer' : 'Show all metrics'}
          </button>
        </div>
        <div className="wd-strip">
          <Stat
            label="Units on hand"
            value={fmt.format(d.stock.onHand)}
            hint={`${d.stock.skusInStock} SKUs in stock`}
          />
          <Stat
            label="Available to promise"
            value={fmt.format(d.stock.availableToPromise)}
            hint={`Sellable ${fmt.format(d.stock.sellableAvailable)} − open reservations`}
          />
          {inbound && (
            <Stat
              label="Inbound today"
              value={
                <Link to="/warehouse/inbound/expected?view=today">
                  {fmt.format(inbound.receivedTodayQty)} / {fmt.format(inbound.expectedTodayQty)}
                </Link>
              }
              hint="Units received vs expected"
            />
          )}
          {d.inventoryValuePaise !== undefined ? (
            <Stat
              label="Inventory value (FIFO)"
              value={inr.format(Number(d.inventoryValuePaise) / 100)}
              hint="Σ remaining cost layers"
            />
          ) : (
            <Stat
              label="Active reservations"
              value={fmt.format(d.reservations.active)}
              hint={`${fmt.format(d.reservations.qty)} units`}
            />
          )}
          <Stat
            label="Bin utilisation"
            value={`${d.bins.avgUtilisationPct}%`}
            hint={`${fmt.format(d.bins.occupied)} of ${fmt.format(d.bins.total)} bins occupied`}
          />
        </div>
        {allMetrics && (
          <div className="wd-strip more" aria-label="All metrics">
            {d.inventoryValuePaise !== undefined && (
              <Stat
                label="Active reservations"
                value={fmt.format(d.reservations.active)}
                hint={`${fmt.format(d.reservations.qty)} units · ${d.reservations.expiringSoon} expiring within 2 h`}
              />
            )}
            <Stat
              label="Negative-risk SKUs"
              value={d.stock.negativeRiskSkus}
              hint="Reservations exceed sellable stock"
              tone={d.stock.negativeRiskSkus ? 'bad' : undefined}
            />
            <Stat
              label="Near-expiry batches"
              value={nearExpiry}
              hint={`${expiry('expired')?.batches ?? 0} expired · ${expiry('lt30')?.batches ?? 0} within 30 days`}
              tone={nearExpiry ? 'warn' : undefined}
            />
            <Stat
              label="Bins full / over / blocked"
              value={`${d.bins.full} / ${d.bins.overCapacity} / ${d.bins.blocked}`}
              hint="Capacity and availability"
            />
            {ops && (
              <>
                <Stat
                  label="Active holds"
                  value={<Link to="/warehouse/inventory/holds">{ops.activeHolds}</Link>}
                  hint={`${fmt.format(ops.heldQty)} units held out of sellable`}
                />
                <Stat
                  label="Open move tasks"
                  value={<Link to="/warehouse/inventory/moves">{ops.openMoves}</Link>}
                  hint={`${ops.openReplenishment} replenishment tasks open`}
                />
              </>
            )}
          </div>
        )}
      </section>

      {/* Inbound as one flow: due → counting → QC → put-away. */}
      {inbound && (
        <section className="wd-panel" aria-label="Inbound flow">
          <div className="wd-panel-head">
            <h2>Inbound flow</h2>
            <Link className="wms-btn" to="/warehouse/inbound/expected">
              Open inbound
            </Link>
          </div>
          <ol className="wd-flow">
            <li>
              <span className="step">Due today</span>
              <Link className="n" to="/warehouse/inbound/expected?view=today">
                {inbound.expectedToday}
              </Link>
              <span className="hint">
                receipts · {inbound.overdue ? `${inbound.overdue} overdue` : 'none overdue'}
              </span>
            </li>
            <li>
              <span className="step">Receiving</span>
              <Link className="n" to="/warehouse/inbound/grns?view=open">
                {inbound.openGrns}
              </Link>
              <span className="hint">
                {inbound.excessPending
                  ? `${inbound.excessPending} waiting for excess approval`
                  : 'GRNs being counted'}
              </span>
            </li>
            <li>
              <span className="step">QC</span>
              <Link className="n" to="/warehouse/inbound/qc">
                {inbound.qcPending}
              </Link>
              <span className="hint">lines in QC hold, not sellable</span>
            </li>
            <li>
              <span className="step">Put-away</span>
              <Link className="n" to="/warehouse/inbound/putaway?view=open">
                {inbound.putawayOpen}
              </Link>
              <span className="hint">
                {inbound.putawayAgeing.tasks
                  ? `${inbound.putawayAgeing.tasks} ageing (${fmt.format(inbound.putawayAgeing.units)} units)`
                  : 'nothing ageing'}
              </span>
            </li>
          </ol>
          {inbound.putawayAgeing.tasks > 0 && (
            <div className="wms-banner warn" role="alert">
              {inbound.putawayAgeing.tasks} put-away tasks (
              {fmt.format(inbound.putawayAgeing.units)} units) have been waiting longer than the
              warehouse limit. Received stock is not sellable until it is put away.{' '}
              <Link to="/warehouse/inbound/putaway?view=ageing">See ageing tasks</Link>
            </div>
          )}
        </section>
      )}

      {/* Outbound as one flow against cut-offs: ready → wave → picking → picked → packed. */}
      {outbound && (
        <section className="wd-panel" aria-label="Outbound flow">
          <div className="wd-panel-head">
            <h2>
              Outbound flow{' '}
              <span className="live">
                {nextCutoff ? `next cut-off ${formatDateTime(nextCutoff)}` : 'no cut-off pending'}
              </span>
            </h2>
            <Link className="wms-btn" to="/warehouse/outbound/waves">
              {outbound.draftWaves
                ? `${outbound.draftWaves} draft wave${outbound.draftWaves === 1 ? '' : 's'}`
                : 'Waves'}
            </Link>
          </div>
          <ol className="wd-flow">
            {OUTBOUND_FLOW.map((f) => {
              const s = stage(f.stage);
              return (
                <li key={f.stage}>
                  <span className="step">{f.label}</span>
                  <Link className="n" to={f.to} aria-label={`${f.label}: ${s?.orders ?? 0} orders`}>
                    {fmt.format(s?.orders ?? 0)}
                  </Link>
                  <span className="hint">
                    {s ? cutoffHint(s) : '0 units'}
                    {f.stage === 'picking' &&
                      ` · ${outbound.openPicklists} pick list${outbound.openPicklists === 1 ? '' : 's'} open`}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* P8: packing and dispatch, today and what is waiting. */}
      {packing && dispatch && (
        <section className="wd-panel" aria-label="Packing and dispatch">
          <div className="wd-panel-head">
            <h2>Packing and dispatch</h2>
            <Link className="wms-btn" to="/warehouse/outbound/manifests">
              {dispatch.openManifests
                ? `${dispatch.openManifests} open manifest${dispatch.openManifests === 1 ? '' : 's'}`
                : 'Manifests'}
            </Link>
          </div>
          <div className="wd-strip">
            <Stat
              label="Boxes being packed"
              value={
                <Link to="/warehouse/outbound/pack?status=packing">
                  {fmt.format(packing.openPackages)}
                </Link>
              }
              hint={`${fmt.format(packing.packedToday)} packed today`}
            />
            <Stat
              label="Packed, awaiting manifest"
              value={
                <Link to="/warehouse/outbound/packed">{fmt.format(packing.awaitingManifest)}</Link>
              }
              hint="Closed boxes not yet scanned onto a manifest"
            />
            <Stat
              label="Awaiting courier signature"
              value={
                <Link to="/warehouse/outbound/manifests?status=closed">
                  {fmt.format(dispatch.awaitingSignature)}
                </Link>
              }
              hint="Closed manifests"
            />
            <Stat
              label="Dispatched today"
              value={
                <Link to="/warehouse/outbound/dispatch-log">
                  {fmt.format(dispatch.dispatchedPackagesToday)}
                </Link>
              }
              hint={`${fmt.format(dispatch.dispatchedOrdersToday)} orders · ${fmt.format(packing.weightOverridesToday)} weight override${packing.weightOverridesToday === 1 ? '' : 's'} today`}
            />
          </div>
        </section>
      )}

      {/* P9: returns, counts, transfers and kitting (each block optional for older servers). */}
      {(returns || counts || transfers || kitting) && (
        <section className="wd-panel" aria-label="Returns, counts and transfers">
          <div className="wd-panel-head">
            <h2>Returns, counts and transfers</h2>
          </div>
          <div className="wd-strip">
            {returns && (
              <Stat
                label="Returns awaiting grading"
                value={
                  <Link to="/warehouse/returns/grading">{fmt.format(returns.awaitingGrading)}</Link>
                }
                hint={`${fmt.format(returns.expected)} expected · ${fmt.format(returns.gradedToday)} graded today`}
                tone={returns.awaitingGrading > 0 ? 'warn' : undefined}
              />
            )}
            {counts && (
              <Stat
                label="Count variances pending"
                value={
                  <Link to="/warehouse/counts/variances">
                    {fmt.format(counts.pendingVariances)}
                  </Link>
                }
                hint={`${fmt.format(counts.openTasks)} open count task${counts.openTasks === 1 ? '' : 's'} · accuracy ${
                  counts.accuracyPct30d === null ? '—' : `${counts.accuracyPct30d.toFixed(1)}%`
                } (30 days)`}
                tone={counts.pendingVariances > 0 ? 'warn' : undefined}
              />
            )}
            {transfers && (
              <Stat
                label="Transfers in transit"
                value={
                  <Link to="/warehouse/transfers/in-transit">
                    {fmt.format(transfers.inTransitOut + transfers.inTransitIn)}
                  </Link>
                }
                hint={`${fmt.format(transfers.inTransitIn)} incoming · ${fmt.format(transfers.awaitingDispatch)} awaiting dispatch`}
                tone={transfers.overdue > 0 ? 'bad' : undefined}
              />
            )}
            {kitting && (
              <Stat
                label="Kits built today"
                value={<Link to="/warehouse/kitting">{fmt.format(kitting.unitsBuiltToday)}</Link>}
                hint={`${fmt.format(kitting.completedToday)} order${kitting.completedToday === 1 ? '' : 's'} done · ${fmt.format(kitting.drafts)} draft${kitting.drafts === 1 ? '' : 's'}`}
              />
            )}
          </div>
        </section>
      )}

      <div className="wd-cols">
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Units by stock state</h2>
            <Link className="wms-btn" to="/warehouse/inventory/stock">
              Stock by SKU
            </Link>
          </div>
          <StockByState stock={d.stock} />
        </section>
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Needs attention</h2>
          </div>
          <ul className="wd-attn">
            <Attention
              label="Negative-risk SKUs"
              count={d.stock.negativeRiskSkus}
              to="/warehouse/inventory/stock?negative_risk=true"
              detail="Reservations exceed sellable stock"
              tone="bad"
            />
            <Attention
              label="Near-expiry batches"
              count={nearExpiry}
              to="/warehouse/inventory/batches?window=30"
              detail={`${expiry('expired')?.batches ?? 0} expired · ${expiry('lt30')?.batches ?? 0} within 30 days`}
              tone="warn"
            />
            {ops && (
              <>
                <Attention
                  label="Adjustments awaiting approval"
                  count={ops.pendingApprovals}
                  to="/warehouse/inventory/adjustments?view=pending_approval"
                  detail={`${ops.openAdjustments} draft or ready to post`}
                  tone="warn"
                />
                <Attention
                  label="Blocked / recalled batches"
                  count={ops.blockedBatches}
                  to="/warehouse/inventory/batches?window=all&status=blocked"
                  detail="Not sellable at any location"
                  tone="bad"
                />
              </>
            )}
            {inbound && (
              <Attention
                label="Overdue receipts"
                count={inbound.overdue}
                to="/warehouse/inbound/expected"
                detail="Expected date has passed"
                tone="warn"
              />
            )}
            {outbound && (
              <>
                <Attention
                  label="Orders past cut-off"
                  count={pastCutoff}
                  to="/warehouse/outbound/ready?status=all"
                  detail="Still in the warehouse after their cut-off"
                  tone="bad"
                />
                <Attention
                  label="Short picks today"
                  count={outbound.shortLinesToday}
                  to="/warehouse/outbound/picklists?view=counts"
                  detail={`${fmt.format(outbound.shortUnitsToday)} units · ${outbound.openShortCounts} bin count${outbound.openShortCounts === 1 ? '' : 's'} open`}
                  tone="warn"
                />
                <Attention
                  label="Unassigned pick lists"
                  count={outbound.unassignedPicklists}
                  to="/warehouse/outbound/picklists?view=unassigned"
                  detail={`${outbound.openPicklists} open in total`}
                  tone="warn"
                />
                {packing && (
                  <>
                    <Attention
                      label="Unpack and put-back"
                      count={packing.unpackRequired + packing.putBackOrders}
                      to="/warehouse/outbound/pack?view=unpack"
                      detail={`${packing.unpackRequired} package${packing.unpackRequired === 1 ? '' : 's'} to unpack · ${packing.putBackOrders} order${packing.putBackOrders === 1 ? '' : 's'} to put back`}
                      tone="warn"
                    />
                    <Attention
                      label="SKU weights flagged"
                      count={packing.flaggedSkuWeights}
                      to="/warehouse/outbound/pack?view=weights"
                      detail="Overridden 3 times: check the catalogue weight"
                      tone="warn"
                    />
                  </>
                )}
                {dispatch && (
                  <Attention
                    label="Packed over 24 h, not dispatched"
                    count={dispatch.exceptions}
                    to="/warehouse/outbound/packed?view=exceptions"
                    detail="Dispatch exceptions"
                    tone="bad"
                  />
                )}
              </>
            )}
            {returns && (
              <Attention
                label="Return exceptions"
                count={returns.exceptions}
                to="/warehouse/returns/grading?exception=true"
                detail={`Unexpected parcels in quarantine · ${returns.expectedOverdue} expected return${returns.expectedOverdue === 1 ? '' : 's'} overdue`}
                tone="warn"
              />
            )}
            {counts && (
              <Attention
                label="Recounts open"
                count={counts.recountsOpen}
                to="/warehouse/counts/tasks?view=recounts"
                detail="Over-tolerance variances waiting for a second counter"
                tone="warn"
              />
            )}
            {transfers && (
              <>
                <Attention
                  label="Transfers overdue in transit"
                  count={transfers.overdue}
                  to="/warehouse/transfers/in-transit?overdue=true"
                  detail="Past expected days plus 3"
                  tone="bad"
                />
                <Attention
                  label="Disputed transfers"
                  count={transfers.disputed}
                  to="/warehouse/transfers?status=disputed"
                  detail="Short receipts waiting for a resolution"
                  tone="warn"
                />
              </>
            )}
            <Attention
              label="Reservations expiring within 2 h"
              count={d.reservations.expiringSoon}
              to="/warehouse/inventory/reservations"
              detail="Release or fulfil before they lapse"
              tone="warn"
            />
          </ul>
        </section>
      </div>

      {d.negativeRisk.length > 0 && (
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Negative risk: reservations exceed sellable stock</h2>
          </div>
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
        </section>
      )}

      <div className="wd-cols three">
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Batches by expiry</h2>
          </div>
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
        </section>
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Movements, last 7 days</h2>
          </div>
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
        </section>
        <section className="wd-panel">
          <div className="wd-panel-head">
            <h2>Coming next</h2>
          </div>
          <ul className="wd-next">
            {LATER_KPIS.map((kpi) => (
              <li key={kpi.label}>
                <span>{kpi.label}</span>
                <span className="wms-badge">Available from {kpi.from}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

export function DashboardPage(): JSX.Element {
  const status = useSystemStatusQuery(undefined, { pollingInterval: 10_000 });
  const warehouses = useWarehousesQuery({ page_size: 50 });
  const [scope, setScope] = useState('');
  const [ping, pingState] = usePingEventMutation();
  const toast = useToast();
  const data = status.data;
  const rows = (name: string): number | undefined =>
    data?.database.tables.find((t) => t.name === name)?.rows;
  const allOk =
    data &&
    data.database.connected &&
    data.queue.connected &&
    data.outbox.failing === 0 &&
    Boolean(data.tenant);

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
          <>
            <select
              className="wd-scope"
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
            <button
              type="button"
              className="wms-btn"
              onClick={() => status.refetch()}
              disabled={status.isFetching}
            >
              {status.isFetching ? 'Refreshing…' : 'Refresh'}
            </button>
          </>
        }
      />

      <LiveKpis scope={scope} />

      {/* System and foundation checks: for the team, folded away from the daily view. */}
      <details className="wd-panel wd-system">
        <summary>
          <span className="title">System status</span>
          {data && (
            <StatusBadge
              status={allOk ? 'ok' : 'down'}
              label={allOk ? 'All checks OK' : 'Needs a look'}
            />
          )}
          <span className="wms-muted">
            {data
              ? `${fmt.format(data.database.tables.length)} tables · ${rows('user_location_scopes') ?? '—'} demo users · ${fmt.format(data.outbox.published)} events · ${rows('audit_entries') ?? '—'} audit entries`
              : 'Checking…'}
          </span>
        </summary>
        {status.isLoading && <Skeleton lines={5} />}
        {status.error && !data && (
          <ErrorState
            message={status.error.message ?? 'Request failed'}
            onRetry={() => status.refetch()}
          />
        )}
        {data && (
          <div className="wd-cols">
            <div>
              <h3>Service checks</h3>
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
            <div>
              <h3>Tables in schema wms</h3>
              <div className="wms-table-wrap wd-tables">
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
                {new Date(data.checkedAt).toLocaleTimeString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })}{' '}
                IST · refreshes every 10 s
              </p>
            </div>
          </div>
        )}
      </details>
    </>
  );
}
