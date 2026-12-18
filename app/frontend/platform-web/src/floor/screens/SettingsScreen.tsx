import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { SupervisorOverride } from '../components/SupervisorOverride';
import { useFloor } from '../floor-state';
import { APP_VERSION, floorErrorMessage } from '../lib/api';
import { readBarcode } from '../lib/barcode';
import { setMuted, signal } from '../lib/feedback';
import { canInstall, install, onInstallChange } from '../lib/pwa';

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
}

/** Reads what a serial scale sends for a few seconds (Web Serial, Chrome on desktop/Android). */
async function readScale(): Promise<string> {
  const serial = (navigator as Navigator & { serial?: { requestPort(): Promise<SerialPortLike> } })
    .serial;
  if (!serial)
    throw new Error(
      'This browser cannot talk to a USB scale (no Web Serial). Weights are typed in.',
    );
  const port = await serial.requestPort();
  await port.open({ baudRate: 9600 });
  const reader = port.readable?.getReader();
  let text = '';
  try {
    const until = Date.now() + 3000;
    while (reader && Date.now() < until && text.length < 200) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<{ value: undefined; done: true }>((r) =>
          setTimeout(() => r({ value: undefined, done: true }), 3000),
        ),
      ]);
      if (done) break;
      if (value) text += new TextDecoder().decode(value);
    }
  } finally {
    reader?.releaseLock();
    await port.close();
  }
  return text.trim() || 'Nothing received: check the cable and the scale protocol.';
}

/** Settings (task.md §11): scanner, printer and scale tests, language, device, log out. */
export function SettingsScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  const [scan, setScan] = useState<string | null>(null);
  const [printCode, setPrintCode] = useState('');
  const [printResult, setPrintResult] = useState<string | null>(null);
  const [scale, setScale] = useState<string | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [installable, setInstallable] = useState(canInstall());
  const [override, setOverride] = useState(false);
  const [overrideResult, setOverrideResult] = useState<string | null>(null);

  useEffect(() => onInstallChange(() => setInstallable(canInstall())), []);

  const daysLeft = f.device
    ? Math.floor((Date.parse(f.device.tokenExpiresAt) - Date.now()) / 86_400_000)
    : null;

  return (
    <Screen title="Settings" onBack={() => navigate('/floor')}>
      <section>
        <h2>Scanner test</h2>
        <ScanInput
          prompt="Scan any barcode"
          onScan={(code) => {
            const r = readBarcode(code);
            signal('success');
            setScan(
              `${r.symbology.toUpperCase()} · ${r.raw}` +
                (r.gs1
                  ? ` · GTIN ${r.gs1.gtin ?? '—'} · batch ${r.gs1.batch ?? '—'} · expiry ${r.gs1.expiry ?? '—'}`
                  : ''),
            );
          }}
        />
        {scan && <p className="fl-big">{scan}</p>}
        <div className="fl-row">
          <button className="fl-btn small" type="button" onClick={() => signal('success')}>
            Success tone
          </button>
          <button className="fl-btn small" type="button" onClick={() => signal('warning')}>
            Warning tone
          </button>
          <button className="fl-btn small" type="button" onClick={() => signal('error')}>
            Error buzz
          </button>
        </div>
        <label className="fl-check">
          <input
            type="checkbox"
            checked={quiet}
            onChange={(e) => {
              setQuiet(e.target.checked);
              setMuted(e.target.checked);
            }}
          />
          Mute sounds and vibration
        </label>
      </section>

      <section>
        <h2>Printer test</h2>
        <form
          className="fl-row"
          onSubmit={async (e) => {
            e.preventDefault();
            setPrintResult(null);
            try {
              const res = await f.api.print('bin', [printCode.trim()]);
              setPrintResult(
                `Label rendered (${res.format.toUpperCase()}, ${res.count}); the print agent sends it to the printer.`,
              );
            } catch (error) {
              f.handleError(error);
              setPrintResult(floorErrorMessage(error));
            }
          }}
        >
          <input
            className="fl-input"
            aria-label="Bin code to print"
            placeholder="Bin code"
            value={printCode}
            onChange={(e) => setPrintCode(e.target.value)}
          />
          <button className="fl-btn" type="submit" disabled={!printCode.trim() || !f.online}>
            Print bin label
          </button>
        </form>
        {printResult && <p className="fl-hint">{printResult}</p>}
      </section>

      <section>
        <h2>Scale test</h2>
        <button
          className="fl-btn"
          type="button"
          onClick={() =>
            readScale()
              .then(setScale)
              .catch((e: Error) => setScale(e.message))
          }
        >
          Read scale
        </button>
        {scale && <p className="fl-hint">{scale}</p>}
      </section>

      <section>
        <h2>Supervisor override</h2>
        <p className="fl-hint">Check that a supervisor's PIN works on this device.</p>
        <button
          className="fl-btn"
          type="button"
          disabled={!f.online}
          onClick={() => setOverride(true)}
        >
          Test supervisor PIN
        </button>
        {overrideResult && <p className="fl-hint">{overrideResult}</p>}
        {override && (
          <SupervisorOverride
            permission="wms.devices.supervisor_override"
            reason="Test only: nothing is approved."
            onGranted={(o) => {
              setOverride(false);
              setOverrideResult(
                `OK: ${o.supervisorName} can approve until ${new Date(o.expiresAt).toLocaleTimeString()}`,
              );
            }}
            onCancel={() => setOverride(false)}
          />
        )}
      </section>

      <section>
        <h2>Language</h2>
        <select className="fl-input" aria-label="Language" value="en" onChange={() => undefined}>
          <option value="en">English</option>
        </select>
        <p className="fl-hint">More languages will be added when the translations are ready.</p>
      </section>

      <section>
        <h2>This device</h2>
        <dl className="fl-facts">
          <dt>Device</dt>
          <dd>{f.device?.label}</dd>
          <dt>Warehouse</dt>
          <dd>{f.boot?.location ? `${f.boot.location.code} · ${f.boot.location.name}` : '—'}</dd>
          <dt>Token expires</dt>
          <dd>
            {f.device ? new Date(f.device.tokenExpiresAt).toLocaleDateString() : '—'}
            {daysLeft !== null ? ` (${daysLeft} days)` : ''}
          </dd>
          <dt>App</dt>
          <dd>{APP_VERSION}</dd>
          <dt>Offline storage</dt>
          <dd>{f.persistent ? 'On' : 'Not available'}</dd>
        </dl>
        {daysLeft !== null && daysLeft <= f.policy.deviceTokenRotateWithinDays && (
          <button
            className="fl-btn"
            type="button"
            disabled={!f.online}
            onClick={() =>
              f
                .rotateToken()
                .then(() => f.setNotice({ kind: 'info', text: 'Device token renewed' }))
                .catch((e) => f.setNotice({ kind: 'error', text: floorErrorMessage(e) }))
            }
          >
            Renew device token
          </button>
        )}
        {installable && (
          <button className="fl-btn" type="button" onClick={() => void install()}>
            Install app
          </button>
        )}
      </section>

      <section>
        <button className="fl-btn block" type="button" onClick={() => navigate('/floor/help')}>
          Help
        </button>
        <button
          className="fl-btn block danger"
          type="button"
          onClick={() => {
            if (
              f.pending.length &&
              !window.confirm(
                `${f.pending.length} action(s) are not sent yet. They stay on this device until you sign in again. Log out?`,
              )
            )
              return;
            void f.signOut('Signed out.');
          }}
        >
          Log out
        </button>
      </section>
    </Screen>
  );
}
