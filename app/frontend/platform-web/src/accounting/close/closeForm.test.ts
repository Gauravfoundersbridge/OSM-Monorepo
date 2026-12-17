import { describe, expect, it } from 'vitest';
import { controlGroup, lastMonthEnd } from './closeForm';

describe('close helpers', () => {
  it('finds the last day of the month before', () => {
    expect(lastMonthEnd('2026-12-17')).toBe('2026-11-30');
    expect(lastMonthEnd('2026-03-01')).toBe('2026-02-28');
    expect(lastMonthEnd('2027-01-05')).toBe('2026-12-31');
  });
  it('groups control accounts under readable headings', () => {
    expect(controlGroup({ systemKey: 'gateway_receivable_razorpay', controlKind: '' })).toBe(
      'Payment gateways',
    );
    expect(controlGroup({ systemKey: 'grni', controlKind: '' })).toBe(
      'Goods received not invoiced',
    );
    expect(controlGroup({ systemKey: 'accounts_receivable', controlKind: 'customer' })).toBe(
      'Customers and vendors',
    );
    expect(controlGroup({ systemKey: '', controlKind: 'location' })).toBe('Inventory');
  });
});
