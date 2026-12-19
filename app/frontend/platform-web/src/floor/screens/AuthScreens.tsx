import { useEffect, useState } from 'react';
import { ScanInput } from '../components/ScanInput';
import { NoticeBar, PinPad, StatusBar } from '../components/Shell';
import { useFloor } from '../floor-state';
import { floorErrorMessage } from '../lib/api';
import { signal } from '../lib/feedback';
import { registrationCode } from '../lib/registration';
import type { DeviceInfo } from '../lib/types';

/** First run: enrol this handheld with the one-time code from Warehouse → Setup → Devices. */
export function RegisterScreen() {
  const f = useFloor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (scanned: string) => {
    setBusy(true);
    setError(null);
    try {
      await f.register(registrationCode(scanned));
      signal('success');
    } catch (e) {
      signal('error');
      setError(floorErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-screen">
      <header className="fl-header">
        <span className="fl-brand">Floor</span>
        <h1>Register this device</h1>
      </header>
      <StatusBar />
      <NoticeBar />
      <main className="fl-main">
        <p className="fl-lead">
          Ask an admin to add this handheld in <b>Warehouse → Setup → Stations &amp; devices</b>,
          then scan the QR code shown there, or type its 10-character code.
        </p>
        <ScanInput prompt="Scan the registration QR" onScan={submit} disabled={busy} />
        {busy && <p>Registering…</p>}
        {error && <p className="fl-error-text">{error}</p>}
      </main>
    </div>
  );
}

/** Device token + employee code + PIN (task.md §11 Sign-in). */
export function SignInScreen() {
  const f = useFloor();
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [employeeCode, setEmployeeCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    f.api
      .device()
      .then(setInfo)
      .catch((e) => f.handleError(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const min = info?.policy.pinMinLength ?? f.policy.pinMinLength;
  const max = info?.policy.pinMaxLength ?? f.policy.pinMaxLength;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await f.signIn(employeeCode.trim(), pin);
      signal('success');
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
    <div className="fl-screen">
      <header className="fl-header">
        <span className="fl-brand">Floor</span>
        <h1>Sign in</h1>
        <span className="fl-who">{f.device?.label}</span>
      </header>
      <StatusBar />
      <NoticeBar />
      <main className="fl-main">
        <dl className="fl-facts">
          <dt>Device</dt>
          <dd>{info?.label ?? f.device?.label}</dd>
          <dt>Warehouse</dt>
          <dd>{f.boot?.location?.name ?? info?.locationId ?? '—'}</dd>
          <dt>Station</dt>
          <dd>{info?.stationId ? 'Assigned' : 'None'}</dd>
        </dl>
        {!f.online && (
          <p className="fl-warn-text">Signing in needs a connection to the warehouse server.</p>
        )}
        {f.pending.length > 0 && (
          <p className="fl-warn-text">
            {f.pending.length} action(s) on this device are waiting for the person who recorded them
            to sign in.
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="fl-field">
            <span>Employee code</span>
            <input
              className="fl-input"
              autoComplete="username"
              autoCapitalize="characters"
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value)}
            />
          </label>
          <PinPad value={pin} onChange={setPin} max={max} />
          {error && <p className="fl-error-text">{error}</p>}
          <button
            className="fl-btn primary block"
            type="submit"
            disabled={busy || !employeeCode.trim() || pin.length < min}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </main>
    </div>
  );
}

/** Idle lock (10 min): the same person's PIN reopens the shift; works offline too. */
export function LockScreen() {
  const f = useFloor();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await f.unlock(pin);
      signal('success');
    } catch (e) {
      signal('error');
      setError(floorErrorMessage(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-screen">
      <header className="fl-header">
        <span className="fl-brand">Floor</span>
        <h1>Locked</h1>
        <span className="fl-who">{f.session?.user.displayName}</span>
      </header>
      <StatusBar />
      <NoticeBar />
      <main className="fl-main">
        <p className="fl-lead">
          Locked after {f.policy.idleLockMinutes} minutes without activity.{' '}
          {f.session?.user.displayName}, enter your PIN.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <PinPad value={pin} onChange={setPin} max={f.policy.pinMaxLength} />
          {error && <p className="fl-error-text">{error}</p>}
          <button
            className="fl-btn primary block"
            type="submit"
            disabled={busy || pin.length < f.policy.pinMinLength}
          >
            Unlock
          </button>
        </form>
        <button
          className="fl-btn block"
          type="button"
          onClick={() => void f.signOut('Signed out. Next person, sign in.')}
        >
          Not {f.session?.user.displayName}? Switch user
        </button>
      </main>
    </div>
  );
}
