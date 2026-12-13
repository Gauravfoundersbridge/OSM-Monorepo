import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { withSample } from '../couriers/data';
import { errorMessages } from '../orders/api';
import { SampleBanner } from '../orders/shared';
import { getCourierPerformance } from './api';
import { samplePerformance } from './sampleAllocation';
import { formatPaise } from '../orders/totals';
import { CourierPerformanceRow, PerformanceGroupBy } from './types';

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

const rate = (v: number | null | undefined) =>
  v == null ? '—' : `${(v * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

/** Courier performance: delivered %, RTO %, TAT and on-time per courier or per lane. */
export function CourierPerformancePage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const by = params.get('by');
  const groupBy: PerformanceGroupBy = by === 'lane' || by === 'mode' ? by : 'courier';
  const [days, setDays] = useState('30');
  const [rows, setRows] = useState<CourierPerformanceRow[] | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setRows(null);
    setErrors([]);
    withSample(
      () => getCourierPerformance({ from: isoDaysAgo(Number(days)), groupBy }),
      () => samplePerformance(groupBy),
    )
      .then((loaded) => {
        if (!active) return;
        setRows(loaded.items);
        setSample(loaded.sample);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [groupBy, days]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Courier performance</h1>
          <p>
            Courier scorecard from your own shipments, per courier, per lane (origin city →
            destination pincode prefix) or per mode. These numbers feed the balanced allocation
            score.
          </p>
        </div>
        <div className="actions">
          <select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="180">Last 180 days</option>
          </select>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Group by">
          {(
            [
              ['courier', 'By courier'],
              ['lane', 'By lane'],
              ['mode', 'By mode'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={groupBy === key}
              className={groupBy === key ? 'active' : undefined}
              onClick={() => setParams(key === 'courier' ? {} : { by: key }, { replace: true })}
            >
              {label}
            </button>
          ))}
        </div>
        {!rows && errors.length === 0 && <p className="muted">Loading…</p>}
        {rows && rows.length === 0 && (
          <div className="empty">
            <strong>No performance data yet</strong>
            Scores build up from your own delivered shipments.
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="table-wrap">
            <table aria-label="Courier performance">
              <thead>
                <tr>
                  <th>Courier</th>
                  {groupBy === 'lane' && <th>Lane</th>}
                  {groupBy === 'mode' && <th>Mode</th>}
                  <th className="num">Shipments</th>
                  <th className="num">Delivered</th>
                  <th className="num">Delivered %</th>
                  <th className="num">RTO</th>
                  <th className="num">RTO %</th>
                  <th className="num">Avg TAT (days)</th>
                  <th className="num">On time %</th>
                  <th className="num">NDR %</th>
                  <th className="num">NDR → delivered</th>
                  <th className="num">Pickup adherence</th>
                  <th className="num">Weight disputes</th>
                  <th className="num">Expected freight / shipment</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.courierAccountId}|${r.lane ?? ''}|${r.mode ?? ''}`}>
                    <td className="strong">{r.courierName}</td>
                    {groupBy === 'lane' && <td>{r.lane ?? '—'}</td>}
                    {groupBy === 'mode' && <td>{r.mode ?? '—'}</td>}
                    <td className="num">{r.shipments.toLocaleString('en-IN')}</td>
                    <td className="num">{r.delivered.toLocaleString('en-IN')}</td>
                    <td className="num">{rate(r.deliveredRate)}</td>
                    <td className="num">{r.rto.toLocaleString('en-IN')}</td>
                    <td className={`num${r.rtoRate > 0.12 ? ' danger' : ''}`}>{rate(r.rtoRate)}</td>
                    <td className="num">
                      {r.avgTatDays == null
                        ? '—'
                        : r.avgTatDays.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                    </td>
                    <td className="num">{rate(r.onTimeRate)}</td>
                    <td className="num">{rate(r.ndrRate)}</td>
                    <td className="num">{rate(r.ndrToDeliveredRate)}</td>
                    <td className="num">{rate(r.pickupAdherenceRate)}</td>
                    <td className="num">{rate(r.weightDisputeRate)}</td>
                    <td className="num">
                      {r.expectedFreightPerShipmentPaise == null
                        ? '—'
                        : formatPaise(r.expectedFreightPerShipmentPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {groupBy === 'lane' && rows && rows.some((r) => r.shipments < 30) && (
          <p className="faint">
            Lanes with fewer than 30 shipments are blended with the platform average when scoring.
          </p>
        )}
      </section>
    </>
  );
}
