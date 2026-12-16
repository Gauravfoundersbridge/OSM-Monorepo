import { CreateOrderInput } from './types';

/** Accepts "+91 98765 43210", "098765-43210", "(98765) 43210" etc.; returns 10 digits or the digits as typed. */
export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export const normalizePincode = (value: string): string => value.replace(/\s/g, '');

/** Checks done in the browser before sending, worded for the person filling the form. */
export function validateOrder(input: CreateOrderInput): string[] {
  const errors: string[] = [];
  if (!input.customerName) errors.push('Enter the customer name.');
  if (!/^[6-9]\d{9}$/.test(input.customerPhone))
    errors.push('Mobile must be a 10-digit Indian mobile number (starting 6–9).');
  if (input.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail))
    errors.push('Email address looks incorrect.');
  const a = input.shippingAddress;
  if (!a.line1) errors.push('Enter address line 1.');
  if (!a.city) errors.push('Enter the city.');
  if (!a.state) errors.push('Enter the state.');
  if (!/^[1-9]\d{5}$/.test(a.pincode)) errors.push('Pincode must be 6 digits.');
  input.lines.forEach((line, i) => {
    const n = `Item ${i + 1}`;
    if (!line.sku) errors.push(`${n}: enter the SKU.`);
    if (!line.name) errors.push(`${n}: enter the item name.`);
    if (!Number.isInteger(line.quantity) || line.quantity < 1)
      errors.push(`${n}: quantity must be a whole number of at least 1.`);
    if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0)
      errors.push(`${n}: enter a valid unit price.`);
  });
  return errors;
}

const FIELD_LABELS: [RegExp, string][] = [
  [/^customerPhone/, 'Mobile'],
  [/^customerName/, 'Customer name'],
  [/^customerEmail/, 'Email'],
  [/^shippingAddress\.pincode/, 'Pincode'],
  [/^shippingAddress\.line1/, 'Address line 1'],
  [/^shippingAddress\.city/, 'City'],
  [/^shippingAddress\.state/, 'State'],
  [/^paymentMode/, 'Payment mode'],
  [/^shippingAmount/, 'Shipping charge'],
  [/^discountAmount/, 'Order discount'],
  [/^lines\.(\d+)\.(\w+)/, ''],
];

/** "customerPhone must be …" → "Mobile must be …"; "lines.0.quantity …" → "Item 1 quantity …". */
export function friendlyServerMessage(message: string): string {
  for (const [pattern, label] of FIELD_LABELS) {
    const match = message.match(pattern);
    if (!match) continue;
    if (!label) return message.replace(pattern, `Item ${Number(match[1]) + 1} ${match[2]}`);
    return message.replace(pattern, label);
  }
  return message;
}
