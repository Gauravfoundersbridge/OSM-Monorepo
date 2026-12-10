import { ReactNode, useCallback, useMemo, useState } from 'react';
import { ToastContext, ToastKind } from './toast-context';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export function ToastProvider({
  children,
  durationMs = 4000,
}: {
  children: ReactNode;
  durationMs?: number;
}): JSX.Element {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const push = useCallback(
    (message: string, kind: ToastKind = 'success') => {
      const id = Date.now() + Math.random();
      setToasts((list) => [...list, { id, kind, message }]);
      setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), durationMs);
    },
    [durationMs],
  );
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="wms-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`wms-toast ${t.kind}`}
            role={t.kind === 'error' ? 'alert' : 'status'}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
