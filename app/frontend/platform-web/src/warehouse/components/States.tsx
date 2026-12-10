import { ReactNode } from 'react';

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}): JSX.Element {
  return (
    <div className="wms-empty">
      <div className="title">{title}</div>
      {children && <div>{children}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

/** Shows the backend's `exceptionMessage` with a retry button. */
export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}): JSX.Element {
  return (
    <div className="wms-error" role="alert">
      <div className="title">Couldn't load this</div>
      <div>{message}</div>
      {onRetry && (
        <button type="button" className="wms-btn" style={{ marginTop: 12 }} onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Skeleton({ lines = 3, width }: { lines?: number; width?: string }): JSX.Element {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="wms-skeleton" style={{ width: width ?? `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }): JSX.Element {
  return <span className="wms-spinner" role="status" aria-label={label} />;
}
