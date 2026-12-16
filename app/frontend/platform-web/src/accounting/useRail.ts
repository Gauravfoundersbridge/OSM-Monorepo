import { useEffect, useState } from 'react';

const RAIL_KEY = 'books.sidebar';
/** Below this width the full sidebar costs wide tables their last columns (as Warehouse). */
const NARROW_QUERY = '(max-width: 1359px)';
const matchNarrow = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_QUERY).matches
    : false;
export const readStored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const writeStored = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
};

/** Whether the sidebar shows as the 72 px icon rail: the person's choice, else the screen width. */
export function useRail(): [boolean, () => void] {
  const [pref, setPref] = useState<string | null>(() => readStored(RAIL_KEY));
  const [narrow, setNarrow] = useState(matchNarrow);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  const rail = pref ? pref === 'rail' : narrow;
  const toggle = () => {
    const next = rail ? 'full' : 'rail';
    setPref(next);
    writeStored(RAIL_KEY, next);
  };
  return [rail, toggle];
}
