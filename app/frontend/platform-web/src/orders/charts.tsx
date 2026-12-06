import { useState } from 'react';
import { formatInr } from './totals';

interface DailyPoint {
  date: string;
  orders: number;
  value: string;
}

const W = 640;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 32 };

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude * 4 >= value) ?? 10;
  return step * magnitude * 4;
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Orders per day: single series, so no legend; hover shows count and value. */
export function DailyOrdersChart({ data }: { data: DailyPoint[] }): JSX.Element {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d.orders)));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(data.length, 1);
  const barW = Math.min(28, slot * 0.6);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const active = hover === null ? null : data[hover];

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Orders per day, last 14 days">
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
          const h = Math.max(0, y(0) - y(d.orders));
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
            top: `${(Math.max(y(active.orders) - 8, 8) / H) * 100}%`,
          }}
        >
          <b>{dayLabel(active.date)}</b>
          {active.orders} {active.orders === 1 ? 'order' : 'orders'} · {formatInr(active.value)}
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
