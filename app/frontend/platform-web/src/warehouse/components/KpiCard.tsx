import { ReactNode } from 'react';

/**
 * Dashboard KPI. When `availableFrom` is set the KPI isn't computable yet and shows an
 * honest "Available from Pn" empty state instead of a fake number (task.md §10).
 */
export function KpiCard({
  label,
  value,
  hint,
  availableFrom,
}: {
  label: string;
  value?: ReactNode;
  hint?: ReactNode;
  availableFrom?: string;
}): JSX.Element {
  return (
    <div className={`wms-kpi${availableFrom ? ' pending' : ''}`}>
      <div className="label">{label}</div>
      <div className="value">{availableFrom ? `Available from ${availableFrom}` : value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
