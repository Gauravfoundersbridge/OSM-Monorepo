import { SlaCards } from '../sla/SlaCards';
import { OpsDashboardCards } from '../dashboard/OpsDashboardCards';
import { ReturnsCard } from '../returns/ReturnsCard';
import { NdrAgeCard } from '../ndr/NdrAgeCard';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { listCourierAccounts } from '../couriers/api';
import { CourierAccount } from '../couriers/types';
import { errorMessages } from '../orders/api';
import { HorizontalBars, StackedDailyChart } from '../orders/charts';
import { DashboardPage } from '../orders/DashboardPage';
import { formatPaise } from '../orders/totals';
import { getShippingDashboard } from './api';
import { ShippingDashboard } from './types';
import { pct, todayIso } from './format';

const RANGES: [string, string][] = [
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['custom', 'Custom'],
];

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Daily milestone series: categorical palette from the design tokens. */
const SERIES = [
  { key: 'pickedUp', label: 'Picked up', colour: 'var(--series-1)' },
  { key: 'delivered', label: 'Delivered', colour: 'var(--good)' },
  { key: 'ndr', label: 'NDR', colour: 'var(--warn)' },
  { key: 'rto', label: 'RTO', colour: 'var(--critical)' },
];

/** Home: ClickPost-style shipping control tower, with the Phase 1 orders overview as a view. */
export function HomeDashboard(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'orders' ? 'orders' : 'shipping';
  return (
    <>
      <div className="view-switch">
        <div className="segmented" role="group" aria-label="Dashboard view">
          <button
            type="button"
            aria-pressed={view === 'shipping'}
            onClick={() => setParams({}, { replace: true })}
          >
            Shipping
          </button>
          <button
            type="button"
            aria-pressed={view === 'orders'}
            onClick={() => setParams({ view: 'orders' }, { replace: true })}
          >
            Orders
          </button>
        </div>
      </div>
      <OpsDashboardCards />
      <SlaCards />
      <NdrAgeCard />
      <ReturnsCard />
      {view === 'orders' ? <DashboardPage /> : <ShippingDashboardPage />}
    </>
  );
}

export function ShippingDashboardPage(): JSX.Element {
  const [range, setRange] = useState('30');
  const [from, setFrom] = useState(isoDaysAgo(30));
  const [to, setTo] = useState(todayIso());
  const [courierAccountId, setCourierAccountId] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [data, setData] = useState<ShippingDashboard | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    listCourierAccounts()
      .then(setAccounts)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (range !== 'custom') {
      setFrom(isoDaysAgo(Number(range)));
      setTo(todayIso());
    }
  }, [range]);

  useEffect(() => {
    let active = true;
    setErrors([]);
    getShippingDashboard({
      from,
      to,
      courierAccountId: courierAccountId || undefined,
      paymentMode: paymentMode || undefined,
    })
      .then((d) => active && setData(d))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    return () => {
      active = false;
    };
  }, [from, to, courierAccountId, paymentMode]);

  /** Every number links to the filtered shipments list (§7.6). */
  const listLink = (tab: string, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...(tab ? { tab } : {}), from, to, ...extra });
    if (courierAccountId) q.set('courierAccountId', courierAccountId);
    if (paymentMode) q.set('paymentMode', paymentMode);
    return `/orders/shipments?${q.toString()}`;
  };

  const t = data?.totals;
  const r = data?.rates;
  const n = (v: number | undefined) => (v == null ? '—' : v.toLocaleString('en-IN'));
  const share = (v: number | undefined) =>
    t && t.shipments && v != null ? `${Math.round((v / t.shipments) * 100)}%` : '';
  const ndrMax = useMemo(
    () =>
      (data?.ndrReasons ?? []).map((x) => ({
        key: x.reason,
        label: x.reason.replace(/_/g, ' '),
        value: x.count,
      })),
    [data],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Control tower</span>
          <h1>Shipping overview</h1>
          <p>Every number opens the matching shipments.</p>
        </div>
        <div className="actions dash-filters">
          <select aria-label="Date range" value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {range === 'custom' && (
            <>
              <input
                type="date"
                aria-label="From"
                value={from}
                max={to}
                onChange={(e) => setFrom(e.target.value)}
              />
              <input
                type="date"
                aria-label="To"
                value={to}
                min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          )}
          <select
            aria-label="Courier"
            value={courierAccountId}
            onChange={(e) => setCourierAccountId(e.target.value)}
          >
            <option value="">All couriers</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Payment mode"
            value={paymentMode}
            onChange={(e) => setPaymentMode(e.target.value)}
          >
            <option value="">COD + prepaid</option>
            <option value="cod">COD</option>
            <option value="prepaid">Prepaid</option>
          </select>
        </div>
      </div>

      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="ship-kpis" aria-label="Shipment status">
        <StatTile label="Total shipments" value={n(t?.shipments)} to={listLink('')} tone="blue" />
        <StatTile
          label="Pickup pending"
          value={n(t?.pickupPending)}
          hint={share(t?.pickupPending)}
          to={listLink('pickup_pending')}
        />
        <StatTile
          label="In transit"
          value={n(t?.inTransit)}
          hint={share(t?.inTransit)}
          to={listLink('in_transit')}
        />
        <StatTile
          label="Out for delivery"
          value={n(t?.outForDelivery)}
          hint={share(t?.outForDelivery)}
          to={listLink('out_for_delivery')}
        />
        <StatTile
          label="Delivered"
          value={n(t?.delivered)}
          hint={share(t?.delivered)}
          to={listLink('delivered')}
          tone="good"
        />
        <StatTile
          label="NDR"
          value={n(t?.ndr)}
          hint={share(t?.ndr)}
          to={listLink('ndr')}
          tone="warn"
        />
        <StatTile
          label="RTO"
          value={n(t?.rto)}
          hint={share(t?.rto)}
          to={listLink('rto_in_transit')}
          tone="bad"
        />
        <StatTile
          label="Lost / damaged"
          value={n(t?.lostDamaged)}
          to={listLink('lost_damaged')}
          tone="bad"
        />
      </section>

      <section className="rate-tiles" aria-label="Performance rates">
        <RateTile label="Delivered" value={pct(r?.deliveredPct)} good />
        <RateTile label="RTO" value={pct(r?.rtoPct)} />
        <RateTile label="NDR" value={pct(r?.ndrPct)} />
        <RateTile label="First-attempt delivery" value={pct(r?.firstAttemptDeliveryPct)} good />
        <RateTile label="On-time delivery (EDD)" value={pct(r?.onTimeDeliveryPct)} good />
        <RateTile
          label="Avg delivery time"
          value={
            r ? `${r.avgDeliveryDays.toLocaleString('en-IN', { maximumFractionDigits: 1 })} d` : '—'
          }
        />
        <RateTile label="Pickup within SLA" value={pct(r?.pickupSlaPct)} good />
      </section>

      <div className="dash-grid">
        <section className="card span-2">
          <div className="card-head">
            <div>
              <h2>Courier milestones per day</h2>
              <span className="card-sub">
                {data ? `${data.range.from} to ${data.range.to}` : 'Loading…'}
              </span>
            </div>
          </div>
          {data ? (
            <StackedDailyChart data={data.daily} series={SERIES} />
          ) : (
            <div className="skeleton" style={{ height: 250 }} />
          )}
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <h2>Exceptions</h2>
              <span className="card-sub">Needs action now</span>
            </div>
            <ul className="exception-links">
              <ExceptionLink
                label="Stuck (no scan)"
                count={data?.exceptions.stuck}
                to={listLink('', { stuck: 'true' })}
              />
              <ExceptionLink
                label="Delayed past EDD"
                count={data?.exceptions.delayed}
                to={listLink('', { delayed: 'true' })}
              />
              <ExceptionLink
                label="Label failures"
                count={data?.exceptions.labelFailures}
                to={listLink('label_pending')}
              />
              <ExceptionLink
                label="Pickups missed"
                count={data?.exceptions.pickupsMissed}
                to="/orders/shipments/pickups?tab=missed"
              />
              <ExceptionLink
                label="Manifests not picked up"
                count={data?.exceptions.overdueManifests}
                to="/orders/shipments/manifests?tab=closed"
              />
            </ul>
          </section>
          <section className="card grow">
            <div className="card-head">
              <h2>COD vs prepaid</h2>
              <span className="card-sub">{t ? `COD value ${formatPaise(t.codPaise)}` : ''}</span>
            </div>
            <div className="split" aria-hidden="true">
              {t && t.codCount + t.prepaidCount > 0 ? (
                <>
                  <span style={{ flex: t.prepaidCount, background: 'var(--series-1)' }} />
                  <span style={{ flex: t.codCount, background: 'var(--series-2)' }} />
                </>
              ) : (
                <span style={{ flex: 1, background: 'var(--neutral-bg)' }} />
              )}
            </div>
            <div className="legend">
              {(data?.byPaymentMode ?? []).map((p) => (
                <div key={p.paymentMode}>
                  <span>
                    <span
                      className="swatch"
                      style={{
                        background: p.paymentMode === 'cod' ? 'var(--series-2)' : 'var(--series-1)',
                      }}
                    />
                    {p.paymentMode === 'cod' ? 'COD' : 'Prepaid'}
                  </span>
                  <span>
                    <strong>{n(p.shipments)}</strong>{' '}
                    <span className="faint">
                      delivered {pct(p.deliveredPct)} · RTO {pct(p.rtoPct)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Courier scorecard</h2>
            <span className="card-sub">
              Compare courier partners on delivery, RTO, NDR and speed
            </span>
          </div>
          <Link className="card-sub" to="/orders/couriers">
            Courier accounts
          </Link>
        </div>
        <div className="table-wrap">
          <table className="orders-table scorecard">
            <thead>
              <tr>
                <th>Courier</th>
                <th className="num">Shipments</th>
                <th className="num">Delivered</th>
                <th className="num">Delivered %</th>
                <th className="num">RTO %</th>
                <th className="num">NDR %</th>
                <th className="num">First attempt %</th>
                <th className="num">On-time %</th>
                <th className="num">Avg days</th>
                <th className="num">In transit</th>
                <th className="num">Stuck</th>
              </tr>
            </thead>
            <tbody>
              {data?.byCourier.length === 0 && (
                <tr>
                  <td colSpan={11} className="faint">
                    No shipments in this period.
                  </td>
                </tr>
              )}
              {data?.byCourier.map((c) => (
                <tr key={c.courierAccountId}>
                  <td>
                    <Link to={listLink('', { courierAccountId: c.courierAccountId })}>
                      {c.courierLabel}
                    </Link>
                  </td>
                  <td className="num">{n(c.shipments)}</td>
                  <td className="num">{n(c.delivered)}</td>
                  <td className="num">
                    <Meter value={c.deliveredPct} tone="good" />
                  </td>
                  <td className="num">
                    <Meter value={c.rtoPct} tone="bad" />
                  </td>
                  <td className="num">{pct(c.ndrPct)}</td>
                  <td className="num">{pct(c.firstAttemptPct)}</td>
                  <td className="num">{pct(c.onTimePct)}</td>
                  <td className="num">
                    {c.avgDeliveryDays.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  </td>
                  <td className="num">{n(c.inTransit)}</td>
                  <td className={`num${c.stuck ? ' warn-text' : ''}`}>{n(c.stuck)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="dash-grid">
        <section className="card">
          <div className="card-head">
            <h2>Zone-wise</h2>
          </div>
          <SmallTable
            head={['Zone', 'Shipments', 'Delivered %', 'RTO %', 'Avg days']}
            rows={(data?.byZone ?? []).map((z) => [
              z.zone,
              n(z.shipments),
              pct(z.deliveredPct),
              pct(z.rtoPct),
              z.avgDeliveryDays.toLocaleString('en-IN', { maximumFractionDigits: 1 }),
            ])}
          />
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Top destination states</h2>
          </div>
          <SmallTable
            head={['State', 'Shipments', 'Delivered %', 'RTO %']}
            rows={(data?.byState ?? []).slice(0, 10).map((s) => [
              <Link key={s.state} to={listLink('', { destinationState: s.state })}>
                {s.state}
              </Link>,
              n(s.shipments),
              pct(s.deliveredPct),
              pct(s.rtoPct),
            ])}
          />
        </section>
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <h2>NDR reasons</h2>
              <Link className="card-sub" to={listLink('ndr')}>
                Open NDR
              </Link>
            </div>
            {ndrMax.length ? (
              <HorizontalBars items={ndrMax} />
            ) : (
              <p className="faint">No NDR in this period.</p>
            )}
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Pickup pending aging</h2>
            </div>
            <HorizontalBars
              items={(data?.pickupAging ?? []).map((b) => ({
                key: b.bucket,
                label: b.bucket,
                value: b.count,
              }))}
            />
          </section>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Orders funnel</h2>
            <span className="card-sub">Orders in the period by furthest step reached</span>
          </div>
          <Link className="card-sub" to="/orders/all">
            All orders
          </Link>
        </div>
        <Funnel funnel={data?.ordersFunnel} />
      </section>
    </>
  );
}

function StatTile({
  label,
  value,
  hint,
  to,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  to: string;
  tone?: string;
}) {
  return (
    <Link className={`stat-tile${tone ? ` ${tone}` : ''}`} to={to}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint ? (
        <span className="stat-hint">{hint} of shipments</span>
      ) : (
        <span className="stat-hint">&nbsp;</span>
      )}
    </Link>
  );
}

function RateTile({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className={`rate-tile${good ? ' good' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="rate-value">{value}</span>
    </div>
  );
}

function ExceptionLink({ label, count, to }: { label: string; count?: number; to: string }) {
  return (
    <li>
      <Link to={to}>
        <span>{label}</span>
        <b className={count ? 'warn-text' : 'faint'}>{count ?? '—'}</b>
      </Link>
    </li>
  );
}

function Meter({ value, tone }: { value: number; tone: 'good' | 'bad' }) {
  return (
    <span className="meter-cell">
      <span className="meter">
        <span
          className={`meter-fill ${tone}`}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </span>
      {pct(value)}
    </span>
  );
}

function SmallTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  if (!rows.length) return <p className="faint">No data in this period.</p>;
  return (
    <div className="table-wrap">
      <table className="orders-table compact">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={i ? 'num' : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className={j ? 'num' : undefined}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FUNNEL: [keyof ShippingDashboard['ordersFunnel'], string, string][] = [
  ['received', 'Received', 'received'],
  ['confirmed', 'Confirmed', 'confirmed'],
  ['allocated', 'Allocated', 'allocated'],
  ['packed', 'Packed', 'packed'],
  ['shipped', 'Shipped', 'shipped'],
  ['delivered', 'Delivered', 'delivered'],
];

function Funnel({ funnel }: { funnel?: ShippingDashboard['ordersFunnel'] }) {
  const max = Math.max(1, ...FUNNEL.map(([k]) => funnel?.[k] ?? 0));
  return (
    <div className="funnel">
      {FUNNEL.map(([key, label, tab]) => {
        const v = funnel?.[key] ?? 0;
        return (
          <Link key={key} to={`/orders/all?tab=${tab}`} className="funnel-step">
            <span className="funnel-bar" style={{ width: `${Math.max(4, (v / max) * 100)}%` }} />
            <span className="funnel-label">{label}</span>
            <b>{funnel ? v.toLocaleString('en-IN') : '—'}</b>
          </Link>
        );
      })}
    </div>
  );
}
