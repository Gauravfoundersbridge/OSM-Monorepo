import { createContext, useContext } from 'react';

export type ToastKind = 'success' | 'error';
export type PushToast = (message: string, kind?: ToastKind) => void;

export const ToastContext = createContext<PushToast>(() => undefined);

export function useToast(): PushToast {
  return useContext(ToastContext);
}
