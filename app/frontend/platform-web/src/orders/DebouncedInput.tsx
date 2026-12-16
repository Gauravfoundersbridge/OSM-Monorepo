import { InputHTMLAttributes, useEffect, useRef, useState } from 'react';

/** Text input that keeps its own draft and reports it after the user pauses typing. */
export function DebouncedInput({
  value,
  onCommit,
  delay = 350,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onCommit: (value: string) => void;
  delay?: number;
}): JSX.Element {
  const [draft, setDraft] = useState(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(() => commit.current(draft), delay);
    return () => clearTimeout(timer);
  }, [draft, value, delay]);

  return <input {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
