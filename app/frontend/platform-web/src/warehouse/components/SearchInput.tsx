import { useEffect, useRef, useState } from 'react';

/** Debounced search box; calls `onSearch` after the user pauses typing. */
export function SearchInput({
  value,
  onSearch,
  placeholder = 'Search…',
  delayMs = 300,
}: {
  value: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  delayMs?: number;
}): JSX.Element {
  const [text, setText] = useState(value);
  const latest = useRef(onSearch);
  latest.current = onSearch;

  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => latest.current(text), delayMs);
    return () => clearTimeout(timer);
  }, [text, value, delayMs]);

  return (
    <input
      type="search"
      aria-label={placeholder}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      style={{ minWidth: 220 }}
    />
  );
}
