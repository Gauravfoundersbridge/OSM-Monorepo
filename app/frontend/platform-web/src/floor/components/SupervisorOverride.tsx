import { useState } from 'react';
import { useFloor } from '../floor-state';
import { floorErrorMessage } from '../lib/api';
import { signal } from '../lib/feedback';
import type { SupervisorOverride as Override } from '../lib/types';
import { PinPad } from './Shell';

/**
 * Supervisor override (P6-FL-02, task.md §7.9): another person with the permission enters
 * their employee code and PIN on this handheld; the server returns a 5-minute token for that
 * one permission, logged as the supervisor's action. Needs a connection.
 */
export function SupervisorOverride({
  permission,
  reason,
  onGranted,
  onCancel,
}: {
  permission: string;
  reason: string;
  onGranted(override: Override): void;
  onCancel(): void;
}) {
  const f = useFloor();
  const [employeeCode, setEmployeeCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await f.api.supervisorPin(employeeCode.trim(), pin, permission);
      signal('success');
      onGranted(res);
    } catch (e) {
      signal('error');
      f.handleError(e);
      setError(floorErrorMessage(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-dialog" role="dialog" aria-label="Supervisor override">
      <h2>Supervisor override</h2>
      <p className="fl-hint">{reason}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="fl-field">
          <span>Supervisor employee code</span>
          <input
            className="fl-input"
            autoCapitalize="characters"
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
          />
        </label>
        <PinPad value={pin} onChange={setPin} max={f.policy.pinMaxLength} />
        {error && <p className="fl-error-text">{error}</p>}
        <div className="fl-row">
          <button
            className="fl-btn primary"
            type="submit"
            disabled={busy || !employeeCode.trim() || pin.length < f.policy.pinMinLength}
          >
            Approve
          </button>
          <button className="fl-btn" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
