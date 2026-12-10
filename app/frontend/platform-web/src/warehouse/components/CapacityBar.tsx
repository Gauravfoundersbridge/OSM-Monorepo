import { capacityLevel } from './kit-utils';

export function CapacityBar({ used, capacity }: { used: number; capacity: number }): JSX.Element {
  const pct = capacity > 0 ? Math.round((used / capacity) * 100) : 0;
  const level = capacityLevel(pct);
  return (
    <div
      className="wms-capacity"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={`${pct}% used${level === 'over' ? ', over capacity' : ''}`}
    >
      <div className="track">
        <div className={`fill ${level}`} style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
      <span className="pct">{pct}%</span>
    </div>
  );
}
