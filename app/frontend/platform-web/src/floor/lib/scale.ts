/**
 * Pack-station scales (task.md §14, P8-FL-01): Web Serial (USB / RS-232 adapters) and Web
 * Bluetooth, with parsers for the common Indian-market protocols. Browser APIs only (D-07).
 * A weight typed in by hand is recorded with source `manual` (weaker evidence for Recon).
 */

export type ScaleProtocol = 'essae' | 'phoenix' | 'mettler' | 'generic';

export interface ScaleReading {
  weightG: number;
  stable: boolean;
}

const UNIT_G: Record<string, number> = { kg: 1000, g: 1, lb: 453.59237, oz: 28.349523 };

/** Maps the configured protocol name (setup → scales) onto a parser. */
export function protocolOf(name: string | null | undefined): ScaleProtocol {
  const p = (name ?? '').toLowerCase();
  if (p.includes('essae')) return 'essae';
  if (p.includes('phoenix')) return 'phoenix';
  if (p.includes('mettler') || p.includes('toledo') || p.includes('sics')) return 'mettler';
  return 'generic';
}

function toGrams(value: string, unit: string | undefined, defaultUnit: string): number | null {
  const n = Number(value.replace(/\s+/g, ''));
  if (!Number.isFinite(n)) return null;
  const factor = UNIT_G[(unit ?? defaultUnit).toLowerCase()] ?? UNIT_G.kg;
  return Math.round(n * factor * 10) / 10;
}

const NUMBER_UNIT = /([-+]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz)?\b/i;

/**
 * One line from the scale → a reading, or null when the line carries no weight (a status
 * line, overload, a command echo). Unstable readings come back with `stable: false` and are
 * never used as the package weight.
 *
 * - Mettler Toledo basic (MT-SICS level 0): `S S      1.234 kg` stable, `S D …` dynamic;
 *   `S I` (busy), `S +` / `S -` (overload / underload) carry no weight.
 * - Essae: `ST,GS,+001.234kg` / `US,NT,…` (ST stable, US unstable), or a bare `+001.234 kg`.
 * - Phoenix: `S +  1.234 kg` / `U …` / `M …` (motion), or a bare weight.
 * - Generic ASCII: the first number with an optional unit; `US`, `?`, `M`/`D` flags or the
 *   word "motion" mark it unstable.
 */
export function parseScaleLine(
  input: string,
  protocol: ScaleProtocol = 'generic',
  defaultUnit = 'kg',
): ScaleReading | null {
  // eslint-disable-next-line no-control-regex
  const line = input.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!line) return null;

  if (protocol === 'mettler') {
    const m = /^S\s+([SD])\s+([-+]?\s*\d+(?:\.\d+)?)\s*([a-z]+)?/i.exec(line);
    if (!m) return null;
    const weightG = toGrams(m[2], m[3], defaultUnit);
    return weightG === null ? null : { weightG, stable: m[1].toUpperCase() === 'S' };
  }

  let stable = true;
  let rest = line;
  if (protocol === 'essae') {
    const m = /^(ST|US|OL)\s*,\s*(?:[A-Z]{2}\s*,\s*)?(.*)$/i.exec(line);
    if (m) {
      if (m[1].toUpperCase() === 'OL') return null;
      stable = m[1].toUpperCase() === 'ST';
      rest = m[2];
    }
  } else if (protocol === 'phoenix') {
    const m = /^([SUM])\s+(.*)$/i.exec(line);
    if (m) {
      stable = m[1].toUpperCase() === 'S';
      rest = m[2];
    }
  } else if (/\bUS\b|\?|\bmotion\b|^[MD]\s|\s[MD]$/i.test(line)) stable = false;

  if (/\b(OL|overload|err)\b/i.test(rest)) return null;
  const m = NUMBER_UNIT.exec(rest);
  if (!m) return null;
  const weightG = toGrams(m[1], m[2], defaultUnit);
  return weightG === null ? null : { weightG, stable };
}

/**
 * The settled weight from a stream of readings: `count` stable readings in a row within
 * `toleranceG` of each other (the last one wins). Unstable readings reset the run.
 */
export function settledWeight(
  readings: (ScaleReading | null)[],
  count = 3,
  toleranceG = 2,
): number | null {
  let run: number[] = [];
  for (const r of readings) {
    if (!r) continue;
    if (!r.stable || r.weightG <= 0) {
      run = [];
      continue;
    }
    if (run.length && Math.abs(r.weightG - run[run.length - 1]) > toleranceG) run = [];
    run.push(r.weightG);
    if (run.length >= count) return run[run.length - 1];
  }
  return null;
}

/** BLE Weight Measurement (0x2A9D): flags, then uint16 weight (0.005 kg or 0.01 lb steps). */
export function parseWeightMeasurement(view: DataView): ScaleReading | null {
  if (view.byteLength < 3) return null;
  const imperial = (view.getUint8(0) & 0x01) === 1;
  const raw = view.getUint16(1, true);
  if (raw === 0xffff) return null; // "measurement unsuccessful"
  const weightG = imperial ? raw * 0.01 * UNIT_G.lb : raw * 5;
  return { weightG: Math.round(weightG * 10) / 10, stable: true };
}

// ---------------------------------------------------------------- connections

export interface ScaleConnection {
  kind: 'serial' | 'bluetooth';
  /** Calls `onReading` per parsed line or notification until `close()`. */
  start(onReading: (reading: ScaleReading | null, raw: string) => void): void;
  close(): Promise<void>;
}

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
}
interface SerialLike {
  requestPort(): Promise<SerialPortLike>;
}

interface GattCharacteristic {
  startNotifications(): Promise<GattCharacteristic>;
  stopNotifications?(): Promise<GattCharacteristic>;
  addEventListener(type: string, listener: (event: Event) => void): void;
  value?: DataView;
}
interface GattService {
  getCharacteristic(uuid: string | number): Promise<GattCharacteristic>;
}
interface GattServer {
  connect(): Promise<GattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string | number): Promise<GattService>;
}
interface BluetoothLike {
  requestDevice(options: {
    acceptAllDevices?: boolean;
    optionalServices?: (string | number)[];
  }): Promise<{ gatt?: GattServer }>;
}

const nav = () =>
  (typeof navigator === 'undefined' ? {} : navigator) as {
    serial?: SerialLike;
    bluetooth?: BluetoothLike;
  };

export const serialSupported = (): boolean => !!nav().serial;
export const bluetoothSupported = (): boolean => !!nav().bluetooth;

/** Splits a byte stream into text lines (CR, LF or CRLF). */
export function lineSplitter(onLine: (line: string) => void) {
  const decoder = new TextDecoder();
  let buffer = '';
  return (chunk: Uint8Array | string) => {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const parts = buffer.split(/\r\n|\r|\n/);
    buffer = parts.pop() ?? '';
    for (const p of parts) if (p.trim()) onLine(p);
    if (buffer.length > 512) buffer = buffer.slice(-128);
  };
}

/** Web Serial: asks for the port (a user gesture), 9600 8N1 unless the scale is set up otherwise. */
export async function connectSerial(
  protocol: ScaleProtocol,
  unit = 'kg',
  baudRate = 9600,
): Promise<ScaleConnection> {
  const serial = nav().serial;
  if (!serial) throw new Error('This browser cannot talk to a USB scale (no Web Serial).');
  const port = await serial.requestPort();
  await port.open({ baudRate });
  const reader = port.readable?.getReader();
  let closed = false;
  return {
    kind: 'serial',
    start(onReading) {
      const split = lineSplitter((line) => onReading(parseScaleLine(line, protocol, unit), line));
      void (async () => {
        while (reader && !closed) {
          const { value, done } = await reader
            .read()
            .catch(() => ({ value: undefined, done: true }));
          if (done) break;
          if (value) split(value);
        }
      })();
    },
    async close() {
      closed = true;
      try {
        await reader?.cancel();
        reader?.releaseLock();
      } finally {
        await port.close().catch(() => undefined);
      }
    },
  };
}

const WEIGHT_SCALE_SERVICE = 0x181d;
const WEIGHT_MEASUREMENT = 0x2a9d;
/** Nordic UART service: most Bluetooth serial bridges on Indian bench scales use it. */
const UART_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const UART_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

/** Web Bluetooth: the standard Weight Scale service, else a UART bridge sending text lines. */
export async function connectBluetooth(
  protocol: ScaleProtocol,
  unit = 'kg',
): Promise<ScaleConnection> {
  const bluetooth = nav().bluetooth;
  if (!bluetooth) throw new Error('This browser has no Web Bluetooth.');
  const device = await bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [WEIGHT_SCALE_SERVICE, UART_SERVICE],
  });
  if (!device.gatt) throw new Error('This Bluetooth device has no GATT server.');
  const server = await device.gatt.connect();
  let characteristic: GattCharacteristic;
  let binary = true;
  try {
    characteristic = await (
      await server.getPrimaryService(WEIGHT_SCALE_SERVICE)
    ).getCharacteristic(WEIGHT_MEASUREMENT);
  } catch {
    characteristic = await (
      await server.getPrimaryService(UART_SERVICE)
    ).getCharacteristic(UART_TX);
    binary = false;
  }
  return {
    kind: 'bluetooth',
    start(onReading) {
      const split = lineSplitter((line) => onReading(parseScaleLine(line, protocol, unit), line));
      characteristic.addEventListener('characteristicvaluechanged', (event) => {
        const value = (event.target as unknown as GattCharacteristic).value;
        if (!value) return;
        if (binary) onReading(parseWeightMeasurement(value), '');
        else split(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      });
      void characteristic.startNotifications();
    },
    async close() {
      await characteristic.stopNotifications?.().catch(() => undefined);
      server.disconnect();
    },
  };
}

/** Reads until the weight settles (or `timeoutMs` passes: then null). */
export function readSettled(
  conn: ScaleConnection,
  timeoutMs = 8000,
  onRaw?: (raw: string, reading: ScaleReading | null) => void,
): Promise<number | null> {
  return new Promise((resolve) => {
    const readings: (ScaleReading | null)[] = [];
    let done = false;
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    conn.start((reading, raw) => {
      onRaw?.(raw, reading);
      readings.push(reading);
      const settled = settledWeight(readings);
      if (settled !== null) finish(settled);
    });
  });
}

/** Settings → scale test: whatever the scale sends for a few seconds, as text. */
export async function readSerialText(ms = 3000): Promise<string> {
  const serial = nav().serial;
  if (!serial)
    throw new Error(
      'This browser cannot talk to a USB scale (no Web Serial). Weights are typed in.',
    );
  const port = await serial.requestPort();
  await port.open({ baudRate: 9600 });
  const reader = port.readable?.getReader();
  let text = '';
  try {
    const until = Date.now() + ms;
    while (reader && Date.now() < until && text.length < 200) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<{ value: undefined; done: true }>((r) =>
          setTimeout(() => r({ value: undefined, done: true }), ms),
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
