import { ConfigService } from '@nestjs/config';
import { CredentialsCipher, parseCredentialsKey } from './credentials-cipher';

const KEY = 'a'.repeat(64);
const cipherWith = (key: string) =>
  new CredentialsCipher({
    getOrThrow: () => ({ courierCredentialsKey: key }),
  } as unknown as ConfigService);

describe('CredentialsCipher', () => {
  it('round-trips values and the stored form does not contain them', () => {
    const cipher = cipherWith(KEY);
    const stored = cipher.encrypt({ apiToken: 'super-secret-token' }, 'org:acc');
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain('super-secret-token');
    expect(cipher.decrypt(stored, 'org:acc')).toEqual({ apiToken: 'super-secret-token' });
  });

  it('uses a fresh IV per write', () => {
    const cipher = cipherWith(KEY);
    expect(cipher.encrypt({ a: 'x' }, 'b')).not.toEqual(cipher.encrypt({ a: 'x' }, 'b'));
  });

  it('refuses another account binding, another key and tampered data without echoing values', () => {
    const stored = cipherWith(KEY).encrypt({ apiToken: 'super-secret-token' }, 'org:acc');
    expect(() => cipherWith(KEY).decrypt(stored, 'org:other')).toThrow(/could not be decrypted/);
    expect(() => cipherWith('b'.repeat(64)).decrypt(stored, 'org:acc')).toThrow(
      /could not be decrypted/,
    );
    const parts = stored.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    try {
      cipherWith(KEY).decrypt(parts.join(':'), 'org:acc');
      throw new Error('expected failure');
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-token');
    }
  });

  it('falls back to a dev key when unset and rejects malformed keys', () => {
    const dev = cipherWith('');
    expect(dev.decrypt(dev.encrypt({ a: '1' }, 'x'), 'x')).toEqual({ a: '1' });
    expect(parseCredentialsKey('')).toBeNull();
    expect(parseCredentialsKey(KEY)).toHaveLength(32);
    expect(parseCredentialsKey(Buffer.alloc(32, 7).toString('base64'))).toHaveLength(32);
    expect(() => parseCredentialsKey('short')).toThrow(/COURIER_CREDENTIALS_KEY/);
  });
});
