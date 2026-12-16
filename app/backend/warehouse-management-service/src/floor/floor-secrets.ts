import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { WMS_FLOOR_POLICY } from '@oms/shared-types';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

/** Crockford base32 without I, L, O, U: easy to read aloud and type on a handheld. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Opaque bearer secret (device token, session token): 32 random bytes, base64url. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens and registration codes are stored only as SHA-256 hex. */
export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** One-time device registration code, shown as text and QR: `XXXXX-XXXXX` (50 bits). */
export function newRegistrationCode(): string {
  let code = '';
  for (let i = 0; i < 10; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** Normalises what a person typed: upper case, no spaces, dash restored. */
export function normaliseRegistrationCode(input: string): string {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return raw.length === 10 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}

const PIN_FORMAT = new RegExp(
  `^\\d{${WMS_FLOOR_POLICY.pinMinLength},${WMS_FLOOR_POLICY.pinMaxLength}}$`,
);

export function isValidPinFormat(pin: string): boolean {
  return PIN_FORMAT.test(pin);
}

/** `scrypt$<salt b64>$<hash b64>`; salt is per PIN. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(pin, salt, 32);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPin(pin: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scryptAsync(pin, Buffer.from(saltB64, 'base64'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * After a rotation the token the device presented keeps working this long, or until the new
 * one is first used, so a lost rotation response can't strand the device. Not in the spec.
 * 60 minutes is proposed, awaiting founder approval (P6-D5).
 */
export const ROTATION_GRACE_MINUTES = 60;

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

/** When a device token stops working (§7.9: tokens rotate every 90 days). */
export function tokenExpiresAt(rotatedAt: Date): Date {
  return addMinutes(rotatedAt, WMS_FLOOR_POLICY.deviceTokenDays * 24 * 60);
}
