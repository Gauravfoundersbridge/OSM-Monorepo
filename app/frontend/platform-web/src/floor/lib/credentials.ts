import type { DeviceInfo, FloorUser } from './types';

/**
 * Device and session credentials on the handheld. A floor device is a dedicated, registered
 * handheld, so they live in localStorage and survive a reload or a restart mid-shift. Tokens
 * are opaque; the server keeps only their hashes and can revoke them.
 */
const DEVICE_KEY = 'wms-floor-device';
const SESSION_KEY = 'wms-floor-session';

export interface StoredDevice extends Omit<DeviceInfo, 'policy'> {
  deviceToken: string;
}

export interface StoredSession {
  sessionToken: string;
  sessionId: string;
  expiresAt: string;
  user: FloorUser;
  /** PBKDF2 of the PIN, to unlock the idle lock while offline (never sent anywhere). */
  pinCheck: { salt: string; hash: string } | null;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the app keeps working until reload */
  }
}

export const loadDevice = () => read<StoredDevice>(DEVICE_KEY);
export const saveDevice = (device: StoredDevice | null) => write(DEVICE_KEY, device);
export const loadSession = () => read<StoredSession>(SESSION_KEY);
export const saveSession = (session: StoredSession | null) => write(SESSION_KEY, session);

// ---------------------------------------------------------------- offline PIN check

const ITERATIONS = 100_000;

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) =>
  new Uint8Array(hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('No WebCrypto');
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    key,
    256,
  );
  return toHex(bits);
}

/** Made at sign-in from the PIN just accepted by the server; null where WebCrypto is missing. */
export async function makePinCheck(pin: string): Promise<StoredSession['pinCheck']> {
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { salt: toHex(salt), hash: await derive(pin, salt) };
  } catch {
    return null;
  }
}

export async function verifyPinCheck(
  pin: string,
  check: StoredSession['pinCheck'],
): Promise<boolean> {
  if (!check) return false;
  try {
    return (await derive(pin, fromHex(check.salt))) === check.hash;
  } catch {
    return false;
  }
}
