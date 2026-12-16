import { useEffect, useState } from 'react';
import { getReasons } from './api';
import { SAMPLE_REASONS, sampleDataEnabled } from './sampleOrders';
import { Reasons } from './types';

let cachedReasons: Promise<Reasons> | null = null;

/** GET /v1/orders/reasons once per page load; falls back to the built-in list in sample mode. */
export function useReasons(): Reasons | null {
  const [reasons, setReasons] = useState<Reasons | null>(null);
  useEffect(() => {
    let active = true;
    cachedReasons ??= getReasons().catch((error: unknown) => {
      cachedReasons = null;
      if (sampleDataEnabled()) return SAMPLE_REASONS;
      throw error;
    });
    cachedReasons
      .then((value) => active && setReasons(value))
      .catch(() => active && setReasons(SAMPLE_REASONS));
    return () => {
      active = false;
    };
  }, []);
  return reasons;
}

/** Test hook: forget the cached reasons. */
export const resetReasonsCache = (): void => {
  cachedReasons = null;
};
