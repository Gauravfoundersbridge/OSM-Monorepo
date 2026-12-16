import { createHmac } from 'crypto';

/**
 * Customer identity keys (Build Spec 1 §7.5 "merge duplicates by phone and email hash", §14 PII).
 * Raw phone and email never reach the customers tables: only a peppered hash (to link orders to
 * one party) and a masked form (to show on screens).
 *
 * scripts/backfill-customers.mjs repeats normalisePhone/normaliseEmail/hashIdentity/mask*;
 * keep the two in step or existing hashes stop matching.
 */
export const IDENTITY_KINDS = ['phone', 'email'] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export interface IdentityKey {
  kind: IdentityKind;
  valueHash: string;
  masked: string;
}

/**
 * Indian mobile/landline to its 10 national digits: drops spaces, dashes, brackets, a leading
 * +91 / 91 / 0. Returns null when the result is not 10 digits (e.g. marketplace-masked numbers).
 */
export function normalisePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 10 || /^0/.test(digits) || /^(\d)\1{9}$/.test(digits)) return null;
  return digits;
}

/** Trimmed, lower-cased email; null when it does not look like an address. */
export function normaliseEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const email = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** HMAC-SHA256 (hex) of `kind:normalisedValue` keyed by the pepper (CUSTOMER_HASH_PEPPER). */
export function hashIdentity(kind: IdentityKind, normalised: string, pepper: string): string {
  return createHmac('sha256', pepper).update(`${kind}:${normalised}`).digest('hex');
}

/** `9876543210` → `98******10`. */
export function maskPhone(normalised: string): string {
  return `${normalised.slice(0, 2)}${'*'.repeat(Math.max(0, normalised.length - 4))}${normalised.slice(-2)}`;
}

/** `asha.verma@gmail.com` → `a***@gmail.com`. */
export function maskEmail(normalised: string): string {
  const at = normalised.lastIndexOf('@');
  return `${normalised.slice(0, 1)}***${normalised.slice(at)}`;
}

/** Usable identity keys for an order's phone and email, phone first (the stronger key). */
export function identityKeys(
  phone: string | null | undefined,
  email: string | null | undefined,
  pepper: string,
): IdentityKey[] {
  const keys: IdentityKey[] = [];
  const p = normalisePhone(phone);
  if (p)
    keys.push({ kind: 'phone', valueHash: hashIdentity('phone', p, pepper), masked: maskPhone(p) });
  const e = normaliseEmail(email);
  if (e)
    keys.push({ kind: 'email', valueHash: hashIdentity('email', e, pepper), masked: maskEmail(e) });
  return keys;
}
