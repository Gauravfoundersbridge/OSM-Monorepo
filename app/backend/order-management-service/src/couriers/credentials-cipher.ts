import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/config';

const ALGORITHM = 'aes-256-gcm';
const FORMAT = 'v1';
const DEV_KEY_SEED = 'oms-development-only-courier-credentials-key';

/**
 * Parses `COURIER_CREDENTIALS_KEY`: 64 hex characters or base64 of exactly 32 bytes. Empty means
 * "use the development key" (returns null). Anything else is a configuration error.
 */
export function parseCredentialsKey(raw: string | undefined): Buffer | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, 'hex');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length === 32 && /^[A-Za-z0-9+/_-]+=*$/.test(value)) return decoded;
  throw new Error(
    'COURIER_CREDENTIALS_KEY must be 32 bytes as 64 hex characters (openssl rand -hex 32) or base64.',
  );
}

/**
 * Encrypts courier account credentials at rest (design note P2-01 §1, Build Spec 1 §14):
 * AES-256-GCM with a random 12-byte IV per write. The account id and tenant are bound in as
 * additional authenticated data, so a ciphertext copied onto another account does not decrypt.
 * Stored form: `v1:<iv>:<tag>:<ciphertext>` (base64). Values are never logged.
 */
@Injectable()
export class CredentialsCipher {
  private static warned = false;
  private readonly logger = new Logger(CredentialsCipher.name);
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    const parsed = parseCredentialsKey(config.getOrThrow<AppConfig>('app').courierCredentialsKey);
    if (parsed) this.key = parsed;
    else if (process.env.NODE_ENV === 'production') {
      // Rule 5 (CLAUDE.md): real courier credentials must never sit under a known key.
      throw new Error('COURIER_CREDENTIALS_KEY must be set in production (openssl rand -hex 32).');
    } else {
      this.key = createHash('sha256').update(DEV_KEY_SEED).digest();
      if (!CredentialsCipher.warned) {
        CredentialsCipher.warned = true;
        this.logger.warn(
          'COURIER_CREDENTIALS_KEY is not set: courier credentials use a development-only key. Set it before storing real credentials.',
        );
      }
    }
  }

  encrypt(values: Record<string, string>, binding: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    cipher.setAAD(Buffer.from(binding, 'utf8'));
    const body = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [FORMAT, iv.toString('base64'), tag.toString('base64'), body.toString('base64')].join(
      ':',
    );
  }

  /** Throws a generic error (never including the payload) when the data or key do not match. */
  decrypt(stored: string, binding: string): Record<string, string> {
    const [format, iv, tag, body] = stored.split(':');
    if (format !== FORMAT || !iv || !tag || body === undefined)
      throw new Error('Stored courier credentials are in an unknown format.');
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, 'base64'));
      decipher.setAAD(Buffer.from(binding, 'utf8'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      const text = Buffer.concat([
        decipher.update(Buffer.from(body, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      return JSON.parse(text) as Record<string, string>;
    } catch {
      throw new Error(
        'Stored courier credentials could not be decrypted (wrong key or tampered data).',
      );
    }
  }
}

/** AAD for one account's credentials. */
export function credentialsBinding(organisationId: string, accountId: string): string {
  return `${organisationId}:${accountId}`;
}
