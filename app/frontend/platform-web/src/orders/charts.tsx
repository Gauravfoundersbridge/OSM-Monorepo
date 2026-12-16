import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatPaise } from './totals';

interface DailyPoint {
  date: string;
  orders: number;
  valuePaise: number;
}

const H = 240;
const PAD = { top: 12, right: 8, bottom: 26, left: 52 };

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude * 4 >= value) ?? 10;
  return step * magnitude * 4;
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export type DailyMetric = 'orders' | 'value';

const compactInr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/**
 * One metric per day (orders or booked value) — never both on two axes. Single series,
 * so no legend; hover shows count and value.
 */
export function DailyOrdersChart({
  data,
  metric = 'orders',
}: {
  data: DailyPoint[];
  metric?: DailyMetric;
}): JSX.Element {
  const [hover, setHover] = useState<number | null>(null);
  // Render at the container's real pixel width so text and bars keep their size at any width.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useLayoutEffect(() => {
    if (box.current?.clientWidth) setW(Math.max(280, box.current.clientWidth));
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      setW(Math.max(280, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const valueOf = (d: DailyPoint) => (metric === 'orders' ? d.orders : d.valuePaise / 100);
  const max = niceMax(Math.max(0, ...data.map(valueOf)));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(data.length, 1);
  const barW = Math.min(36, slot * 0.55);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const active = hover === null ? null : data[hover];

  return (
    <div className="chart" ref={box}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`${metric === 'orders' ? 'Orders' : 'Booked value'} per day, last 14 days`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis-label" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {metric === 'value' ? compactInr.format(t) : Number.isInteger(t) ? t : t.toFixed(1)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const h = Math.max(0, y(0) - y(valueOf(d)));
          const r = Math.min(4, h / 2, barW / 2);
          const x = cx - barW / 2;
          const top = y(0) - h;
          return (
            <g key={d.date}>
              {h > 0 && (
                <path
                  className={`bar${hover !== null && hover !== i ? ' dim' : ''}`}
                  d={`M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${y(0)} Z`}
                />
              )}
              {(i % 2 === data.length % 2 || data.length <= 7) && (
                <text className="axis-label" x={cx} y={H - 8} textAnchor="middle">
                  {dayLabel(d.date)}
                </text>
              )}
              <rect
                className="hit"
                x={PAD.left + slot * i}
                y={PAD.top}
                width={slot}
                height={innerH}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {active && hover !== null && (
        <div
          className="tooltip"
          style={{
            left: `${((PAD.left + slot * hover + slot / 2) / W) * 100}%`,
            top: `${(Math.max(y(valueOf(active)) - 8, 8) / H) * 100}%`,
          }}
        >
          <b>{dayLabel(active.date)}</b>
          {active.orders} {active.orders === 1 ? 'order' : 'orders'} ·{' '}
          {formatPaise(active.valuePaise)}
        </div>
      )}
    </div>
  );
}

export interface BarItem {
  key: string;
  label: string;
  value: number;
}

/** Magnitude per category: one hue, labelled rows, so identity never relies on colour. */
export function HorizontalBars({ items }: { items: BarItem[] }): JSX.Element {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="hbars">
      {items.map((item) => (
        <div className="hbar" key={item.key} title={`${item.label}: ${item.value}`}>
          <span className="muted">{item.label}</span>
          <div className="hbar-track">
            <div className="hbar-fill" style={{ width: `${(item.value / max) * 100}%` }} />
          </div>
          <span className="hbar-value">{item.value}</span>
        </div>
      ))}
    </div>
  );
}

export interface StackSeries {
  key: string;
  label: string;
  colour: string;
}

/**
 * Stacked bars per day (shipping dashboard). Each series has a fixed colour and a legend with
 * labels; hover lists every series' value for the day.
 */
export function StackedDailyChart({
  data,
  series,
}: {
  data: ({ date: string } & Record<string, number | string>)[];
  series: StackSeries[];
}): JSX.Element {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useLayoutEffect(() => {
    if (box.current?.clientWidth) setW(Math.max(280, box.current.clientWidth));
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      setW(Math.max(280, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const value = (d: Record<string, number | string>, key: string) => Number(d[key] ?? 0);
  const totals = data.map((d) => series.reduce((sum, s) => sum + value(d, s.key), 0));
  const max = niceMax(Math.max(0, ...totals));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(data.length, 1);
  const barW = Math.min(28, slot * 0.6);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const step = Math.max(1, Math.ceil(data.length / 10));
  const active = hover === null ? null : data[hover];

  return (
    <div className="chart" ref={box}>
      <div className="legend inline-legend">
        {series.map((s) => (
          <span key={s.key}>
            <span className="swatch" style={{ background: s.colour }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Shipments per day">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis-label" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {Number.isInteger(t) ? t : t.toFixed(1)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          let acc = 0;
          return (
            <g key={d.date} className={hover !== null && hover !== i ? 'dim-group' : undefined}>
              {series.map((s) => {
                const v = value(d, s.key);
                if (!v) return null;
                const top = y(acc + v);
                const bottom = y(acc);
                acc += v;
                return (
                  <rect
                    key={s.key}
                    x={cx - barW / 2}
                    y={top}
                    width={barW}
                    height={Math.max(0, bottom - top - 1)}
                    fill={s.colour}
                  />
                );
              })}
              {i % step === 0 && (
                <text className="axis-label" x={cx} y={H - 8} textAnchor="middle">
                  {dayLabel(d.date)}
                </text>
              )}
              <rect
                className="hit"
                x={PAD.left + slot * i}
                y={PAD.top}
                width={slot}
                height={innerH}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {active && hover !== null && (
        <div
          className="tooltip"
          style={{
            left: `${((PAD.left + slot * hover + slot / 2) / W) * 100}%`,
            top: `${(Math.max(y(totals[hover]) - 8, 8) / H) * 100}%`,
          }}
        >
          <b>{dayLabel(active.date)}</b>
          {series.map((s) => (
            <span key={s.key} className="tt-row">
              <span className="swatch" style={{ background: s.colour }} />
              {s.label} {value(active, s.key)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
