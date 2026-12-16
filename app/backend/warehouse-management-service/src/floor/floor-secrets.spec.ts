import {
  hashPin,
  isValidPinFormat,
  newRegistrationCode,
  newToken,
  normaliseRegistrationCode,
  sha256,
  tokenExpiresAt,
  verifyPin,
} from './floor-secrets';

describe('floor secrets', () => {
  it('issues distinct url-safe tokens and stores only their hash', () => {
    const a = newToken();
    const b = newToken();
    expect(a).not.toEqual(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sha256(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256(a)).not.toContain(a);
  });

  it('makes readable registration codes and normalises typed input', () => {
    const code = newRegistrationCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(normaliseRegistrationCode(` ${code.toLowerCase().replace('-', ' ')} `)).toEqual(code);
  });

  it('accepts 4–6 digit PINs only', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12a4')).toBe(false);
  });

  it('hashes PINs with a per-PIN salt and verifies them', async () => {
    const first = await hashPin('4821');
    const second = await hashPin('4821');
    expect(first).not.toEqual(second);
    await expect(verifyPin('4821', first)).resolves.toBe(true);
    await expect(verifyPin('4822', first)).resolves.toBe(false);
    await expect(verifyPin('4821', null)).resolves.toBe(false);
    await expect(verifyPin('4821', 'plain$x')).resolves.toBe(false);
  });

  it('expires device tokens 90 days after rotation', () => {
    const rotated = new Date('2026-01-01T00:00:00Z');
    expect(tokenExpiresAt(rotated).toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });
});
