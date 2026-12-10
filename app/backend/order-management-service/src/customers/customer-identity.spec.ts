import {
  hashIdentity,
  identityKeys,
  maskEmail,
  maskPhone,
  normaliseEmail,
  normalisePhone,
} from './customer-identity';

describe('customer identity keys', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['+91-98765-43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
    ['(98765) 43210', '9876543210'],
  ])('normalises phone %p to its 10 national digits', (raw, expected) => {
    expect(normalisePhone(raw)).toBe(expected);
  });

  it.each([['98765'], ['xxxxxx3210'], ['0000000000'], ['9999999999'], [''], [null]])(
    'rejects unusable phone %p',
    (raw) => {
      expect(normalisePhone(raw)).toBeNull();
    },
  );

  it('normalises email case and surrounding spaces, rejects non-addresses', () => {
    expect(normaliseEmail('  Asha.Verma@Gmail.COM ')).toBe('asha.verma@gmail.com');
    expect(normaliseEmail('not-an-email')).toBeNull();
    expect(normaliseEmail(undefined)).toBeNull();
  });

  it('masks phone and email for display', () => {
    expect(maskPhone('9876543210')).toBe('98******10');
    expect(maskEmail('asha.verma@gmail.com')).toBe('a***@gmail.com');
  });

  it('hashes deterministically, with the pepper and the kind in the key', () => {
    const a = hashIdentity('phone', '9876543210', 'pepper-1');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIdentity('phone', '9876543210', 'pepper-1')).toBe(a);
    expect(hashIdentity('phone', '9876543210', 'pepper-2')).not.toBe(a);
    expect(hashIdentity('email', '9876543210', 'pepper-1')).not.toBe(a);
  });

  it('gives the same key for differently formatted values and never exposes the raw value', () => {
    const [p1, e1] = identityKeys('+91 98765 43210', 'Asha@Example.com', 'pep');
    const [p2, e2] = identityKeys('09876543210', ' asha@example.com', 'pep');
    expect(p1.valueHash).toBe(p2.valueHash);
    expect(e1.valueHash).toBe(e2.valueHash);
    expect(p1).toEqual({ kind: 'phone', valueHash: expect.any(String), masked: '98******10' });
    expect(e1.masked).toBe('a***@example.com');
    expect(JSON.stringify([p1, e1])).not.toMatch(/9876543210|asha@example/);
  });

  it('returns no keys when neither phone nor email is usable', () => {
    expect(identityKeys('xxxx', '', 'pep')).toEqual([]);
  });
});
