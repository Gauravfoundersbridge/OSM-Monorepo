import { useCallback, useEffect, useRef, useState } from 'react';
import { signal, type Feedback } from './feedback';

/**
 * Sound + vibration + a screen flash for scan results (task.md §11: long buzz plus red screen
 * for an error). `message` is what the screen shows under the scan prompt.
 */
export function useFeedback() {
  const [flash, setFlash] = useState<'error' | 'warning' | null>(null);
  const [message, setMessage] = useState<{ kind: Feedback; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  const give = useCallback((kind: Feedback, text = '') => {
    signal(kind);
    setMessage(text ? { kind, text } : null);
    clearTimeout(timer.current);
    if (kind === 'success') setFlash(null);
    else {
      setFlash(kind);
      timer.current = setTimeout(() => setFlash(null), kind === 'error' ? 900 : 500);
    }
  }, []);

  return { flash, message, give, clear: () => setMessage(null) };
}
