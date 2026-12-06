import { friendlyServerMessage, normalizePhone, validateOrder } from './validation';

describe('normalizePhone', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['098765-43210', '9876543210'],
    ['(98765) 43210', '9876543210'],
    ['12345', '12345'],
  ])('%s → %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));
});

describe('validateOrder', () => {
  const base = {
    paymentMode: 'cod' as const,
    customerName: 'Asha',
    customerPhone: '9876543210',
    shippingAddress: { line1: '1 Road', city: 'Pune', state: 'MH', pincode: '411001' },
    lines: [{ sku: 'A', name: 'Mug', quantity: 1, unitPrice: 100 }],
  };

  it('passes a complete order', () => expect(validateOrder(base)).toEqual([]));

  it('explains each problem in plain words', () => {
    expect(
      validateOrder({
        ...base,
        customerPhone: '12345',
        shippingAddress: { ...base.shippingAddress, pincode: '4110' },
        lines: [{ sku: '', name: 'Mug', quantity: 0, unitPrice: 100 }],
      }),
    ).toEqual([
      'Mobile must be a 10-digit Indian mobile number (starting 6–9).',
      'Pincode must be 6 digits.',
      'Item 1: enter the SKU.',
      'Item 1: quantity must be a whole number of at least 1.',
    ]);
  });
});

describe('friendlyServerMessage', () => {
  it('replaces API field names with form labels', () => {
    expect(friendlyServerMessage('customerPhone must be a 10-digit Indian mobile')).toBe(
      'Mobile must be a 10-digit Indian mobile',
    );
    expect(friendlyServerMessage('lines.1.quantity must not be less than 1')).toBe(
      'Item 2 quantity must not be less than 1',
    );
  });
});
