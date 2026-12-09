import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessages } from './errors';

export interface AsyncState<T> {
  data: T | null;
  errors: string[];
  loading: boolean;
  /** Load again (after a change). */
  reload: () => void;
  setData: (value: T | null) => void;
}

/**
 * Loads data for a screen. `key` decides when to load again: pass a string built from
 * every input the loader uses (ids, filters), so a change of filter refetches.
 * Stale responses from an earlier key are dropped.
 */
export function useAsync<T>(load: () => Promise<T>, key: string): AsyncState<T> {
  const loader = useRef(load);
  loader.current = load;
  const [data, setData] = useState<T | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrors([]);
    loader
      .current()
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error: unknown) => {
        if (active) setErrors(errorMessages(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, errors, loading, reload, setData };
}
