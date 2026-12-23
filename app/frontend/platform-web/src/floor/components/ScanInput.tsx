import { useEffect, useRef, useState } from 'react';
import { cameraScanSupported } from '../lib/camera';
import { CameraScanner } from './CameraScanner';

interface Props {
  /** Called once per scan (Enter from a keyboard-wedge scanner, the camera, or typed + Go). */
  onScan(code: string): void;
  prompt: string;
  /** Keep focus on the hidden input so a hardware scanner always lands here. */
  autoFocus?: boolean;
  disabled?: boolean;
}

/**
 * Scanner input (P6-FL-03, task.md §11 Input). A keyboard-wedge scanner types into a focused
 * input and ends with Enter; `inputMode="none"` keeps the soft keyboard down. "Type" opens a
 * visible field for a damaged label; "Camera" uses the browser's own BarcodeDetector where the
 * device has one (D-07: no ZXing dependency).
 */
export function ScanInput({ onScan, prompt, autoFocus = true, disabled = false }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [camera, setCamera] = useState(false);

  useEffect(() => {
    if (!autoFocus || typing || camera || disabled) return;
    const focus = () => {
      const active = document.activeElement;
      // Don't steal focus from a field the person is filling in.
      if (
        active &&
        active !== document.body &&
        active !== ref.current &&
        active.tagName !== 'BUTTON'
      )
        return;
      ref.current?.focus({ preventScroll: true });
    };
    focus();
    const id = setInterval(focus, 500);
    return () => clearInterval(id);
  }, [autoFocus, typing, camera, disabled]);

  const submit = (value: string) => {
    const code = value.trim();
    if (code && !disabled) onScan(code);
  };

  return (
    <div className="fl-scan">
      <div className="fl-scan-prompt" aria-live="polite">
        <span className="fl-scan-icon" aria-hidden>
          ▮▯▮
        </span>
        {prompt}
      </div>
      <input
        ref={ref}
        className="fl-scan-wedge"
        aria-label={prompt}
        inputMode="none"
        autoComplete="off"
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            const value = e.currentTarget.value;
            e.currentTarget.value = '';
            submit(value);
          }
        }}
      />
      {typing ? (
        <form
          className="fl-row"
          onSubmit={(e) => {
            e.preventDefault();
            submit(typed);
            setTyped('');
            setTyping(false);
          }}
        >
          <input
            className="fl-input"
            aria-label="Type the code"
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button className="fl-btn primary" type="submit" disabled={!typed.trim()}>
            Go
          </button>
          <button className="fl-btn" type="button" onClick={() => setTyping(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="fl-row">
          <button
            className="fl-btn small"
            type="button"
            disabled={disabled}
            onClick={() => setTyping(true)}
          >
            Type code
          </button>
          {cameraScanSupported() && (
            <button
              className="fl-btn small"
              type="button"
              disabled={disabled}
              onClick={() => setCamera(true)}
            >
              Camera
            </button>
          )}
        </div>
      )}
      {camera && (
        <CameraScanner
          onDetected={(code) => {
            setCamera(false);
            submit(code);
          }}
          onClose={() => setCamera(false)}
        />
      )}
    </div>
  );
}
