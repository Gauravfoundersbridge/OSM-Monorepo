import { ReactNode } from 'react';

export function FilterBar({
  children,
  activeCount = 0,
  onClear,
}: {
  children: ReactNode;
  activeCount?: number;
  onClear?: () => void;
}): JSX.Element {
  return (
    <div className="wms-toolbar" role="group" aria-label="Filters">
      {children}
      {activeCount > 0 && onClear && (
        <button type="button" className="wms-btn" onClick={onClear}>
          Clear filters ({activeCount})
        </button>
      )}
    </div>
  );
}
